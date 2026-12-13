const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Interrupteur des inscriptions aux formations : par formation et général, appliqué côté serveur.
const EMAILS = ['pres@freg.test.com', 'membre@freg.test.com'];
const SLUG = 'formation-freg-test';

describe('Ouverture / fermeture des inscriptions aux formations', () => {
  const users = {}; const tokens = {};
  let formation;
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const register = () => request(app).post(`/api/formations/${formation.id}/register`).set(as('membre'))
    .send({ name: 'Aminata Diop', email: 'membre@freg.test.com' });

  beforeAll(async () => {
    await prisma.formation.deleteMany({ where: { slug: SLUG } });
    await cleanupTestUsers(EMAILS);
    users.pres = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' });
    users.membre = await createTestUser({ email: EMAILS[1] });
    Object.keys(users).forEach((k) => { tokens[k] = signAccessToken(users[k]); });
    formation = await prisma.formation.create({ data: { slug: SLUG, title: 'Formation freg', description: 'Description de test suffisante', status: 'PUBLISHED' } });
  });

  afterAll(async () => {
    await prisma.formationRegistration.deleteMany({ where: { formationId: formation.id } });
    await prisma.formation.deleteMany({ where: { slug: SLUG } });
    await prisma.setting.updateMany({ where: { key: 'formations.registrationsOpen' }, data: { value: 'true' } });
    await prisma.notification.deleteMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('les inscriptions sont ouvertes par défaut et exposées à l\'API publique', async () => {
    const list = await request(app).get('/api/formations');
    expect(list.body.data.find((f) => f.id === formation.id).registrationOpen).toBe(true);
    expect((await register()).status).toBe(201);
  });

  it('réserve l\'interrupteur à l\'équipe formation', async () => {
    expect((await request(app).patch(`/api/formations/${formation.id}/registration-open`).send({ open: false })).status).toBe(401);
    expect((await request(app).patch(`/api/formations/${formation.id}/registration-open`).set(as('membre')).send({ open: false })).status).toBe(403);
    expect((await request(app).put('/api/formations/registrations-open').set(as('membre')).send({ open: false })).status).toBe(403);
    expect((await request(app).patch(`/api/formations/${formation.id}/registration-open`).set(as('pres')).send({ open: 'non' })).status).toBe(400);
  });

  it('une formation fermée refuse les inscriptions avec un message clair, puis les accepte à la réouverture', async () => {
    const closed = await request(app).patch(`/api/formations/${formation.id}/registration-open`).set(as('pres')).send({ open: false });
    expect(closed.status).toBe(200);
    expect(closed.body.data.registrationOpen).toBe(false);
    const res = await register();
    expect(res.status).toBe(403);
    expect(res.body.message || res.body.error).toMatch(/fermées/);
    const list = await request(app).get('/api/formations');
    expect(list.body.data.find((f) => f.id === formation.id).registrationOpen).toBe(false);

    await request(app).patch(`/api/formations/${formation.id}/registration-open`).set(as('pres')).send({ open: true });
    expect((await register()).status).toBe(201);
  });

  it('l\'interrupteur général ferme toutes les formations et se voit dans les réglages publics', async () => {
    const off = await request(app).put('/api/formations/registrations-open').set(as('pres')).send({ open: false });
    expect(off.status).toBe(200);
    expect((await register()).status).toBe(403);
    const pub = await request(app).get('/api/settings/public');
    expect(pub.body.data['formations.registrationsOpen']).toBe(false);

    await request(app).put('/api/formations/registrations-open').set(as('pres')).send({ open: true });
    expect((await register()).status).toBe(201);
    const pub2 = await request(app).get('/api/settings/public');
    expect(pub2.body.data['formations.registrationsOpen']).toBe(true);
  });

  it('la création et la modification acceptent registrationOpen', async () => {
    const created = await request(app).post('/api/formations').set(as('pres'))
      .send({ title: 'Formation freg création', description: 'Description de test suffisante', registrationOpen: false });
    expect(created.status).toBe(201);
    expect(created.body.data.registrationOpen).toBe(false);
    const upd = await request(app).put(`/api/formations/${created.body.data.id}`).set(as('pres'))
      .send({ title: 'Formation freg création', description: 'Description de test suffisante', registrationOpen: true });
    expect(upd.body.data.registrationOpen).toBe(true);
    await prisma.formation.delete({ where: { id: created.body.data.id } });
  });
});
