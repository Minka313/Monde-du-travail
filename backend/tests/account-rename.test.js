const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Chacun peut changer son propre nom depuis Mon espace (jamais l'e-mail ni le rôle)
const EMAIL = 'renommer@account.test.com';

describe('Changer son nom depuis Mon espace', () => {
  let user; let token;
  const put = (body) => request(app).put('/api/auth/me/name').set({ Authorization: `Bearer ${token}` }).send(body);

  beforeAll(async () => {
    await cleanupTestUsers([EMAIL]);
    user = await createTestUser({ email: EMAIL, firstName: 'Aminata', lastName: 'Diop' });
    token = signAccessToken(user);
  });
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { userId: user.id, action: 'account.rename' } });
    await cleanupTestUsers([EMAIL]);
    await prisma.$disconnect();
  });

  it('exige un compte connecté', async () => {
    expect((await request(app).put('/api/auth/me/name').send({ firstName: 'Zoé', lastName: 'Ba' })).status).toBe(401);
  });

  it('met à jour le prénom et le nom, espaces nettoyés, et garde une trace', async () => {
    const res = await put({ firstName: '  Aminata  Fatou ', lastName: ' Diop-Sow ', role: 'ULTRA_ADMIN', email: 'autre@x.com' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ firstName: 'Aminata Fatou', lastName: 'Diop-Sow', email: EMAIL });
    const row = await prisma.user.findUnique({ where: { id: user.id } });
    expect(row.role).toBe(user.role); // le rôle et l'e-mail ne bougent pas
    expect(row.email).toBe(EMAIL);
    expect(await prisma.auditLog.count({ where: { userId: user.id, action: 'account.rename' } })).toBe(1);
  });

  it('refuse un nom vide, trop court, avec chiffres ou balises', async () => {
    for (const body of [{ firstName: '', lastName: 'Ba' }, { firstName: 'A', lastName: 'Ba' }, { firstName: 'Zoé' }, { firstName: '<b>Zoé</b>', lastName: 'Ba' }, { firstName: 'Zoé', lastName: 'Ba2' }, { firstName: 'x'.repeat(61), lastName: 'Ba' }]) {
      expect((await put(body)).status).toBe(400);
    }
    expect((await prisma.user.findUnique({ where: { id: user.id } })).firstName).toBe('Aminata Fatou');
  });
});
