const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Alerte « prochaine session » : double confirmation par e-mail, un e-mail à la réouverture des inscriptions, désinscription par lien.
const EMAILS = ['pres@falert.test.com', 'membre@falert.test.com'];
const ALERT_MAILS = ['alice@falert.example.org', 'bob@falert.example.org'];

describe('Alerte « prochaine session » des formations', () => {
  let pres; let member;
  const tokenOf = async (email) => (await prisma.formationAlert.findUnique({ where: { email } })).token;
  const setGlobal = (open) => request(app).put('/api/formations/registrations-open').set({ Authorization: `Bearer ${pres}` }).send({ open });

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    pres = signAccessToken(await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' }));
    member = signAccessToken(await createTestUser({ email: EMAILS[1] }));
    await prisma.formationAlert.deleteMany({ where: { email: { in: ALERT_MAILS } } });
  });

  afterAll(async () => {
    await prisma.formationAlert.deleteMany({ where: { email: { in: ALERT_MAILS } } });
    await prisma.setting.updateMany({ where: { key: 'formations.registrationsOpen' }, data: { value: 'true' } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it("refuse une adresse invalide et confirme l'adresse par un lien avant toute alerte", async () => {
    expect((await request(app).post('/api/formations/alerts').send({ email: 'pas-un-mail' })).status).toBe(400);
    const res = await request(app).post('/api/formations/alerts').send({ email: 'Alice@falert.example.org' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('PENDING');
    let alert = await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[0] } });
    expect(alert.confirmedAt).toBeNull();
    // un jeton inventé ou mal formé est refusé
    expect((await request(app).post('/api/formations/alerts/confirm').send({ token: 'abc' })).status).toBe(400);
    expect((await request(app).post('/api/formations/alerts/confirm').send({ token: 'a'.repeat(48) })).status).toBe(400);
    expect((await request(app).post('/api/formations/alerts/confirm').send({ token: alert.token })).status).toBe(200);
    alert = await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[0] } });
    expect(alert.confirmedAt).not.toBeNull();
    // déjà confirmée
    expect((await request(app).post('/api/formations/alerts').send({ email: ALERT_MAILS[0] })).body.data.status).toBe('ALREADY');
  });

  it("à la réouverture générale, les personnes confirmées sont prévenues une seule fois ; les autres non", async () => {
    await request(app).post('/api/formations/alerts').send({ email: ALERT_MAILS[1] }); // pas confirmée
    expect((await setGlobal(false)).status).toBe(200);
    expect((await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[0] } })).notifiedAt).toBeNull();
    expect((await setGlobal(true)).status).toBe(200);
    const alice = await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[0] } });
    expect(alice.notifiedAt).not.toBeNull();
    expect(alice.pendingNotify).toBe(false);
    const bob = await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[1] } });
    expect(bob.notifiedAt).toBeNull();
    // ouvrir alors que c'était déjà ouvert ne renvoie rien
    const before = alice.notifiedAt.getTime();
    await setGlobal(true);
    expect((await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[0] } })).notifiedAt.getTime()).toBe(before);
  });

  it("le lien de désinscription supprime l'adresse ; les compteurs sont réservés à l'équipe", async () => {
    expect((await request(app).post('/api/formations/alerts/unsubscribe').send({ token: await tokenOf(ALERT_MAILS[0]) })).status).toBe(200);
    expect(await prisma.formationAlert.findUnique({ where: { email: ALERT_MAILS[0] } })).toBeNull();
    expect((await request(app).get('/api/formations/alerts/count')).status).toBe(401);
    expect((await request(app).get('/api/formations/alerts/count').set({ Authorization: `Bearer ${member}` })).status).toBe(403);
    const res = await request(app).get('/api/formations/alerts/count').set({ Authorization: `Bearer ${pres}` });
    expect(res.status).toBe(200);
    expect(res.body.data.waiting).toBeGreaterThanOrEqual(1);
  });

  it('le message affiché quand les inscriptions sont fermées est un réglage public modifiable', async () => {
    const { ensureDefaults } = require('../src/services/settingsService');
    await ensureDefaults();
    const res = await request(app).get('/api/settings/public');
    expect(res.body.data['formations.closedMessage']).toMatch(/session/);
  });
});
