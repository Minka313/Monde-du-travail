const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Canal d'écoute : un membre écrit à la Présidence, qui répond. Fil privé, garde-fous, notifications.
const EMAILS = ['pres@listen.test.com', 'jeune@listen.test.com', 'autre@listen.test.com', 'visiteur@listen.test.com'];

describe("Canal d'écoute", () => {
  const users = {}; const tokens = {};
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const api = (method, url, who, body) => request(app)[method](`/api/listening${url}`).set(as(who)).send(body || {});
  const notifs = (who) => prisma.notification.findMany({ where: { userId: users[who].id }, orderBy: { createdAt: 'desc' } });
  let thread;

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    users.pres = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN', firstName: 'Awa', lastName: 'Présidente' });
    users.jeune = await createTestUser({ email: EMAILS[1], firstName: 'Aminata', lastName: 'Diop' });
    users.autre = await createTestUser({ email: EMAILS[2] });
    users.visiteur = await createTestUser({ email: EMAILS[3], role: 'VISITOR', firstName: 'Ousmane', lastName: 'Sow' });
    Object.keys(users).forEach((k) => { tokens[k] = signAccessToken(users[k]); });
  });

  afterAll(async () => {
    await prisma.listeningThread.deleteMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } } });
    await prisma.notification.deleteMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('refuse les anonymes et vérifie le sujet et la longueur du message', async () => {
    expect((await request(app).get('/api/listening/threads')).status).toBe(401);
    expect((await api('post', '/threads', 'jeune', { topic: 'INCONNU', message: 'Un message assez long pour passer.' })).status).toBe(400);
    expect((await api('post', '/threads', 'jeune', { topic: 'ORIENTATION', message: 'court' })).status).toBe(400);
    expect((await api('post', '/threads', 'jeune', { topic: 'ORIENTATION', message: 'x'.repeat(3001) })).status).toBe(400);
  });

  it('un jeune écrit au club et la Présidence est prévenue', async () => {
    const res = await api('post', '/threads', 'jeune', { topic: 'PERSONNEL', message: 'Je ne sais plus quoi faire après le bac, je me sens perdu.' });
    expect(res.status).toBe(201);
    thread = res.body.data;
    expect(thread).toMatchObject({ status: 'OPEN', topic: 'PERSONNEL' });
    expect(thread.messages).toHaveLength(1);
    expect((await notifs('pres'))[0].title).toMatch(/écrit au club/);
  });

  it('une conversation est privée : ni les autres membres ni les anonymes', async () => {
    expect((await api('get', `/threads/${thread.id}`, 'autre')).status).toBe(403);
    expect((await api('post', `/threads/${thread.id}/messages`, 'autre', { message: 'Je m\'incruste dans ce fil.' })).status).toBe(403);
    expect((await api('get', `/threads/${thread.id}`, 'jeune')).status).toBe(200);
    const asPres = await api('get', `/threads/${thread.id}`, 'pres');
    expect(asPres.status).toBe(200);
    expect(asPres.body.data.author.fullName).toBe('Aminata Diop');
    expect((await api('get', '/threads/inconnu', 'jeune')).status).toBe(404);
    const mine = await api('get', '/threads', 'autre');
    expect(mine.body.data.threads).toHaveLength(0);
  });

  it('la Présidence répond : le fil passe à « répondu », le jeune est prévenu et voit un message non lu', async () => {
    expect((await api('post', `/threads/${thread.id}/messages`, 'pres', { message: 'ok' })).status).toBe(400);
    const reply = await api('post', `/threads/${thread.id}/messages`, 'pres', { message: 'Merci de nous avoir écrit. Tu n\'es pas seul(e) : passons le test RIASEC ensemble.' });
    expect(reply.status).toBe(201);
    expect(reply.body.data.fromStaff).toBe(true);
    expect((await notifs('jeune'))[0].title).toMatch(/répondu/);
    let mine = (await api('get', '/threads', 'jeune')).body.data;
    expect(mine.unread).toBe(1);
    expect(mine.threads[0]).toMatchObject({ status: 'ANSWERED', unread: 1 });
    // lire le fil marque la réponse comme lue
    const opened = await api('get', `/threads/${thread.id}`, 'jeune');
    expect(opened.body.data.messages).toHaveLength(2);
    mine = (await api('get', '/threads', 'jeune')).body.data;
    expect(mine.unread).toBe(0);
  });

  it('le jeune relance : le fil repasse « en attente » ; la Présidence peut le clore puis le rouvrir', async () => {
    expect((await api('post', `/threads/${thread.id}/messages`, 'jeune', { message: 'Merci beaucoup, je le fais ce soir.' })).status).toBe(201);
    expect((await api('get', `/threads/${thread.id}`, 'jeune')).body.data.status).toBe('OPEN');
    expect((await api('patch', `/admin/threads/${thread.id}`, 'jeune', { status: 'CLOSED' })).status).toBe(403);
    expect((await api('patch', `/admin/threads/${thread.id}`, 'pres', { status: 'ANSWERED' })).status).toBe(400);
    expect((await api('patch', `/admin/threads/${thread.id}`, 'pres', { status: 'CLOSED' })).status).toBe(200);
    expect((await api('get', `/threads/${thread.id}`, 'jeune')).body.data.status).toBe('CLOSED');
    expect((await api('patch', `/admin/threads/${thread.id}`, 'pres', { status: 'OPEN' })).status).toBe(200);
  });

  it('la liste de la Présidence est réservée, avec des compteurs et le nombre de messages non lus', async () => {
    expect((await api('get', '/admin/threads', 'jeune')).status).toBe(403);
    const res = await api('get', '/admin/threads', 'pres');
    expect(res.status).toBe(200);
    expect(res.body.data.counts.OPEN).toBeGreaterThanOrEqual(1);
    const row = res.body.data.threads.find((t) => t.id === thread.id);
    expect(row.author.fullName).toBe('Aminata Diop');
    expect(row.unread).toBe(1);
    expect((await api('get', '/admin/threads?status=CLOSED', 'pres')).body.data.threads.find((t) => t.id === thread.id)).toBeUndefined();
  });

  it('garde-fous : trois conversations en cours au plus', async () => {
    expect((await api('post', '/threads', 'visiteur', { topic: 'COMPTE', message: 'Je n\'arrive pas à me connecter au site.' })).status).toBe(201);
    expect((await api('post', '/threads', 'visiteur', { topic: 'IDEE', message: 'Une idée pour améliorer la page des concours.' })).status).toBe(201);
    expect((await api('post', '/threads', 'visiteur', { topic: 'AUTRE', message: 'Une troisième question à vous poser.' })).status).toBe(201);
    const fourth = await api('post', '/threads', 'visiteur', { topic: 'AUTRE', message: 'Et une quatrième, pour voir la limite.' });
    expect(fourth.status).toBe(400);
    expect(fourth.body.message).toMatch(/conversations en cours/);
  });
});
