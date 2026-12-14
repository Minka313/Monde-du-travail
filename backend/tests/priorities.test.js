const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// « À traiter » : récapitulatif réservé à la Présidence de tout ce qui attend une action
const EMAILS = ['pres@prio.test.com', 'jeune@prio.test.com'];

describe('Récapitulatif « À traiter »', () => {
  let pres; let jeune; let jeuneUser;
  const get = (token) => request(app).get('/api/super-dashboard/priorities').set({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    pres = signAccessToken(await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' }));
    jeuneUser = await createTestUser({ email: EMAILS[1] });
    jeune = signAccessToken(jeuneUser);
  });

  afterAll(async () => {
    await prisma.listeningThread.deleteMany({ where: { userId: jeuneUser.id } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('est réservé à la Présidence', async () => {
    expect((await request(app).get('/api/super-dashboard/priorities')).status).toBe(401);
    expect((await get(jeune)).status).toBe(403);
    expect((await get(pres)).status).toBe(200);
  });

  it('compte les messages d\'écoute en attente et renvoie le module où les traiter', async () => {
    const before = (await get(pres)).body.data.items.find((i) => i.key === 'ecoute')?.count || 0;
    await prisma.listeningThread.create({ data: { userId: jeuneUser.id, topic: 'AUTRE', messages: { create: { authorId: jeuneUser.id, body: 'Un message en attente de réponse.' } } } });
    const data = (await get(pres)).body.data;
    const item = data.items.find((i) => i.key === 'ecoute');
    expect(item.count).toBe(before + 1);
    expect(item).toMatchObject({ module: 'ecoute', urgent: true });
    expect(item.text).toMatch(/en attente/);
    expect(data.total).toBeGreaterThanOrEqual(before + 1);
    expect(data.info).toHaveProperty('formationAlerts');
    // une ligne à zéro n'apparaît pas
    expect(data.items.every((i) => i.count > 0)).toBe(true);
  });
});
