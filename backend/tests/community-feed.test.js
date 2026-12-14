const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Fil d'activité de la Communauté : public pour tous, plus riche pour les adhérents, sans nom de personne
const EMAILS = ['auteur@feed.test.com', 'membre@feed.test.com', 'visiteur@feed.test.com'];

describe('Fil d\'activité de la Communauté', () => {
  let author; let tokens = {}; let topic; let meeting; let group; let channel; let message;
  const feed = (who) => request(app).get('/api/community/feed').set(who ? { Authorization: `Bearer ${tokens[who]}` } : {});

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    author = await createTestUser({ email: EMAILS[0], firstName: 'Fatou', lastName: 'Secrète' });
    const member = await createTestUser({ email: EMAILS[1] });
    const visitor = await createTestUser({ email: EMAILS[2], role: 'VISITOR' });
    tokens = { member: signAccessToken(member), visitor: signAccessToken(visitor) };
    topic = await prisma.topic.create({ data: { title: 'Comment choisir ma filière après le bac ?', content: 'Je suis en terminale et j\'hésite entre plusieurs voies.', category: 'Orientation & métiers', authorId: author.id } });
    meeting = await prisma.meeting.create({ data: { title: 'Réunion générale du samedi', startsAt: new Date(Date.now() + 2 * 86400000), audiences: ['MEMBERS'], createdById: author.id } });
    group = await prisma.mentorGroup.create({ data: { title: 'Préparer le concours de l\'ENA', domain: 'Concours', mentorId: author.id, createdById: author.id, capacity: 8, status: 'OPEN' } });
    channel = await prisma.chatChannel.upsert({ where: { slug: 'annonces' }, update: {}, create: { slug: 'annonces', name: 'Annonces', staffOnlyPost: true } });
    message = await prisma.chatMessage.create({ data: { channelId: channel.id, authorId: author.id, body: 'Rappel : la réunion générale a lieu samedi à 21 h.' } });
  });

  afterAll(async () => {
    await prisma.chatMessage.deleteMany({ where: { id: message.id } });
    await prisma.mentorGroup.deleteMany({ where: { id: group.id } });
    await prisma.meeting.deleteMany({ where: { id: meeting.id } });
    await prisma.topic.deleteMany({ where: { id: topic.id } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('est public : les questions sans réponse sont signalées, sans aucun nom de personne', async () => {
    const res = await feed();
    expect(res.status).toBe(200);
    expect(res.body.data.audience).toBe('public');
    const item = res.body.data.recent.find((i) => i.title === topic.title);
    expect(item).toMatchObject({ type: 'unanswered', url: `forum-topic.html?id=${topic.id}` });
    expect(JSON.stringify(res.body)).not.toMatch(/Fatou|Secrète|auteur@feed/);
    expect(res.body.data.upcoming).toEqual([]);
    expect(res.body.data.recent.some((i) => i.type === 'announcement')).toBe(false);
  });

  it('un compte gratuit voit le public, pas les rencontres, groupes ni annonces', async () => {
    const res = await feed('visitor');
    expect(res.body.data.audience).toBe('visitor');
    expect(res.body.data.upcoming).toEqual([]);
    expect(res.body.data.recent.some((i) => i.type === 'announcement')).toBe(false);
  });

  it('un adhérent voit en plus les rencontres, les groupes ouverts et les annonces du bureau', async () => {
    const res = await feed('member');
    expect(res.body.data.audience).toBe('member');
    const types = res.body.data.upcoming.map((i) => i.type);
    expect(types).toEqual(expect.arrayContaining(['meeting', 'group']));
    expect(res.body.data.upcoming.find((i) => i.type === 'group').excerpt).toMatch(/8 places/);
    expect(res.body.data.recent.some((i) => i.type === 'announcement' && /réunion générale/.test(i.excerpt))).toBe(true);
    // un jeton invalide ne casse pas le fil : on retombe sur le public
    const bad = await request(app).get('/api/community/feed').set({ Authorization: 'Bearer nimporte.quoi' });
    expect(bad.status).toBe(200);
    expect(bad.body.data.audience).toBe('public');
  });
});
