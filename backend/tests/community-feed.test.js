const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Fil d'activité de la Communauté : public pour tous, plus riche pour les adhérents, sans nom de personne
const EMAILS = ['auteur@feed.test.com', 'membre@feed.test.com', 'visiteur@feed.test.com'];

describe('Fil d\'activité de la Communauté', () => {
  let author; let tokens = {}; let topic; let meeting; let group; let channel; let message; let channelCreated = false;
  const feed = (who) => request(app).get('/api/community/feed').set(who ? { Authorization: `Bearer ${tokens[who]}` } : {});

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    author = await createTestUser({ email: EMAILS[0], firstName: 'Fatou', lastName: 'Secrète' });
    const member = await createTestUser({ email: EMAILS[1] });
    const visitor = await createTestUser({ email: EMAILS[2], role: 'VISITOR' });
    tokens = { member: signAccessToken(member), visitor: signAccessToken(visitor) };
    topic = await prisma.topic.create({ data: { title: 'Comment choisir ma filière après le bac ?', content: 'Je suis en terminale et j\'hésite entre plusieurs voies.', category: 'Orientation & métiers', authorId: author.id } });
    meeting = await prisma.meeting.create({ data: { title: 'Réunion générale du samedi', startsAt: new Date(Date.now() + 2 * 86400000), audiences: ['MEMBERS'], createdById: author.id } });
    group = await prisma.chatChannel.create({ data: { slug: `feed-test-ena-${Date.now().toString(36)}`, name: 'Préparer le concours de l\'ENA', domain: 'Concours', capacity: 8, visibility: 'LISTED', isPrivate: true, members: { create: { userId: author.id, role: 'ADMIN' } } } });
    channel = await prisma.chatChannel.findUnique({ where: { slug: 'annonces' } });
    if (!channel) { channel = await prisma.chatChannel.create({ data: { slug: 'annonces', name: 'Annonces', staffOnlyPost: true } }); channelCreated = true; }
    message = await prisma.chatMessage.create({ data: { channelId: channel.id, authorId: author.id, body: 'Rappel : la réunion générale a lieu samedi à 21 h.' } });
  });

  afterAll(async () => {
    await prisma.chatMessage.deleteMany({ where: { id: message.id } });
    // Le salon ne crée ses salons de départ que si la table est vide : on ne laisse pas un salon orphelin
    if (channelCreated) await prisma.chatChannel.deleteMany({ where: { id: channel.id } });
    await prisma.chatChannel.deleteMany({ where: { id: group.id } });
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

  it('un compte gratuit voit le public, les groupes proposés et les annonces, pas les rencontres', async () => {
    const res = await feed('visitor');
    expect(res.body.data.audience).toBe('visitor');
    expect(res.body.data.upcoming.map((i) => i.type)).toEqual(['group']);
    expect(res.body.data.upcoming[0].url).toBe(`salon.html?salon=${group.slug}`);
    expect(res.body.data.recent.some((i) => i.type === 'announcement' && /réunion générale/.test(i.excerpt))).toBe(true);
  });

  it('un adhérent voit en plus les rencontres, les groupes ouverts et les annonces du bureau', async () => {
    const res = await feed('member');
    expect(res.body.data.audience).toBe('member');
    const types = res.body.data.upcoming.map((i) => i.type);
    expect(types).toEqual(expect.arrayContaining(['meeting', 'group']));
    expect(res.body.data.upcoming.find((i) => i.type === 'group').excerpt).toMatch(/7 places/);
    expect(res.body.data.recent.some((i) => i.type === 'announcement' && /réunion générale/.test(i.excerpt))).toBe(true);
    // un jeton invalide ne casse pas le fil : on retombe sur le public
    const bad = await request(app).get('/api/community/feed').set({ Authorization: 'Bearer nimporte.quoi' });
    expect(bad.status).toBe(200);
    expect(bad.body.data.audience).toBe('public');
  });

  describe('Mon activité et résumé hebdomadaire', () => {
    const me = (who) => request(app).get('/api/community/me').set(who ? { Authorization: `Bearer ${tokens[who]}` } : {});
    let authorToken;
    beforeAll(() => { authorToken = signAccessToken(author); });

    it('exige un compte connecté', async () => {
      expect((await me()).status).toBe(401);
    });

    it("montre à l'auteur sa question en attente, et à l'animateur son groupe", async () => {
      const res = await request(app).get('/api/community/me').set({ Authorization: `Bearer ${authorToken}` });
      expect(res.status).toBe(200);
      expect(res.body.data.topics.find((t) => t.title === topic.title)).toMatchObject({ status: 'waiting', url: `forum-topic.html?id=${topic.id}` });
      expect(res.body.data.groups.find((g) => g.title === group.name)).toMatchObject({ role: 'mentor' });
      expect(res.body.data.digestOptIn).toBe(false);
    });

    it("ne montre pas la question d'un autre, ni de rencontres à un compte gratuit", async () => {
      const mem = await me('member');
      expect(mem.body.data.topics).toEqual([]);
      const vis = await me('visitor');
      expect(vis.body.data).toMatchObject({ audience: 'visitor', meetings: [], groups: [] });
    });

    it('prépare pour un adhérent les rencontres de la semaine et les groupes ouverts, rien pour un compte gratuit', async () => {
      const CommunityFeedService = require('../src/services/communityFeedService');
      const memberRow = await prisma.user.findUnique({ where: { email: EMAILS[1] } });
      const visitorRow = await prisma.user.findUnique({ where: { email: EMAILS[2] } });
      const mine = await CommunityFeedService.weeklyForMember(memberRow, new Date());
      expect(mine.meetings.map((m) => m.title)).toContain(meeting.title);
      expect(mine.groups.map((g) => g.title)).toContain(group.name);
      expect(await CommunityFeedService.weeklyForMember(visitorRow, new Date())).toEqual({ meetings: [], groups: [] });
    });

    it("rassemble forum, articles et rencontres dans un seul e-mail, sans injecter de HTML", async () => {
      const EmailService = require('../src/services/emailService');
      const spy = jest.spyOn(EmailService, 'sendMail').mockResolvedValue({ success: true });
      try {
        await EmailService.notifyForumDigest({
          to: 'x@y.z', firstName: '<b>Aïcha</b>', unanswered: 2,
          topics: [{ id: 't1', title: 'Quel BTS choisir ?', replyCount: 3 }],
          posts: [{ slug: 'cv-parfait', title: 'Réussir son CV' }],
          meetings: [{ title: 'Réunion du samedi', at: new Date(Date.now() + 86400000) }],
          groups: [{ title: 'Groupe concours' }],
        });
        const html = spy.mock.calls[0][0].html;
        expect(html).toEqual(expect.stringContaining('Quel BTS choisir ?'));
        expect(html).toEqual(expect.stringContaining('Réussir son CV'));
        expect(html).toEqual(expect.stringContaining('Réunion du samedi'));
        expect(html).toEqual(expect.stringContaining('Groupe concours'));
        expect(html).not.toContain('<b>Aïcha</b>');
        expect(spy.mock.calls[0][0].subject).toMatch(/résumé de la semaine/);
      } finally { spy.mockRestore(); }
    });

    it('calcule des badges privés à partir de l\'activité réelle, avec la piste pour obtenir les autres', async () => {
      const res = await request(app).get('/api/community/me').set({ Authorization: `Bearer ${authorToken}` });
      const badges = Object.fromEntries(res.body.data.profile.badges.map((b) => [b.id, b]));
      expect(badges['first-question'].earned).toBe(true);
      expect(badges.member.earned).toBe(true);
      expect(badges['first-help']).toMatchObject({ earned: false, url: 'forum.html?status=unanswered' });
      expect(badges.solidarity).toMatchObject({ earned: false, progress: '0/5' });
      expect(res.body.data.profile.counts).toEqual({ questions: 1, helps: 0, recognized: 0 });
      // obtenus d'abord
      const order = res.body.data.profile.badges.map((b) => b.earned);
      expect(order).toEqual([...order].sort((a, b) => Number(b) - Number(a)));
    });

    it('compte les coups de main (pas ses propres fils) et les réponses reconnues', async () => {
      const helper = await prisma.user.findUnique({ where: { email: EMAILS[1] } });
      const mine = await prisma.topic.create({ data: { title: 'Ma propre question', content: 'Contenu de test suffisamment long.', category: 'Orientation & métiers', authorId: helper.id } });
      const r1 = await prisma.reply.create({ data: { content: 'Réponse sur le fil de quelqu\'un', topicId: topic.id, authorId: helper.id, endorsedAt: new Date() } });
      const r2 = await prisma.reply.create({ data: { content: 'Réponse sur son propre fil', topicId: mine.id, authorId: helper.id } });
      try {
        const res = await me('member');
        expect(res.body.data.profile.counts).toEqual({ questions: 1, helps: 1, recognized: 1 });
        const badges = Object.fromEntries(res.body.data.profile.badges.map((b) => [b.id, b.earned]));
        expect(badges).toMatchObject({ 'first-question': true, 'first-help': true, recognized: true, solidarity: false });
        // le compte gratuit n'obtient pas « Membre du club »
        const vis = await me('visitor');
        expect(vis.body.data.profile.badges.find((b) => b.id === 'member').earned).toBe(false);
      } finally {
        await prisma.reply.deleteMany({ where: { id: { in: [r1.id, r2.id] } } });
        await prisma.topic.deleteMany({ where: { id: mine.id } });
      }
    });

    it("affiche à côté des réponses du forum uniquement les badges d'entraide, jamais les privés", async () => {
      const helper = await prisma.user.findUnique({ where: { email: EMAILS[1] } });
      const plain = await prisma.reply.create({ data: { content: 'Une réponse simple, pas encore reconnue.', topicId: topic.id, authorId: helper.id } });
      let page = await request(app).get(`/api/forum/${topic.id}`);
      let reply = page.body.data.replies.find((r) => r.id === plain.id);
      expect(reply.author.communityBadges).toEqual([]); // un coup de main ne suffit pas
      await prisma.reply.update({ where: { id: plain.id }, data: { endorsedAt: new Date() } });
      try {
        page = await request(app).get(`/api/forum/${topic.id}`);
        reply = page.body.data.replies.find((r) => r.id === plain.id);
        expect(reply.author.communityBadges.map((b) => b.id)).toEqual(['recognized']);
        expect(JSON.stringify(reply.author.communityBadges)).not.toMatch(/first-question|first-help|member|group/);
        expect(page.body.data.author.communityBadges).toEqual([]); // l'auteur du fil n'a rien répondu
      } finally {
        await prisma.reply.deleteMany({ where: { id: plain.id } });
      }
    });
  });
});
