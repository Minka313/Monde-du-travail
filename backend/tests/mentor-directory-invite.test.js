const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const EmailService = require('../src/services/emailService');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Annuaire des mentors : un président peut aussi être mentor ; il invite les mentors à choisir, sans jamais publier à leur place.
const EMAILS = ['ultra@mdi.test.com', 'm1@mdi.test.com', 'm2@mdi.test.com'];

describe('Invitation des mentors à choisir pour l\'annuaire', () => {
  let ultra, m1, m2, t, spy;
  const as = (token) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ultra = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' });
    m1 = await createTestUser({ email: EMAILS[1], firstName: 'Moussa' });
    m2 = await createTestUser({ email: EMAILS[2], firstName: 'Awa' });
    const role = await prisma.adminRole.upsert({
      where: { name: 'MENTOR_EXPERT' }, update: {},
      create: { name: 'MENTOR_EXPERT', description: 'Mentor', isSystem: true, requiresApproval: false },
    });
    for (const u of [ultra, m1, m2]) {
      await prisma.userAdminRole.create({ data: { userId: u.id, adminRoleId: role.id, status: 'APPROVED', reviewedAt: new Date() } });
    }
    await prisma.mentorProfile.create({ data: { userId: m2.id, headline: 'Médecin', domains: 'Santé', bio: 'Je suis médecin.', isPublic: true } });
    t = { ultra: signAccessToken(ultra), m1: signAccessToken(m1) };
    spy = jest.spyOn(EmailService, 'notifyMentorDirectoryInvite').mockResolvedValue(true);
  });

  afterAll(async () => {
    spy.mockRestore();
    await prisma.mentorProfile.deleteMany({ where: { userId: { in: [ultra.id, m1.id, m2.id] } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('reconnaît comme mentor un président qui porte aussi le rôle de mentor', async () => {
    const ctx = (await request(app).get('/api/mentoring/context').set(as(t.ultra))).body.data;
    expect(ctx).toMatchObject({ isPresident: true, isMentor: true, profilePublic: false });
  });

  it('refuse l\'invitation à un mentor ordinaire', async () => {
    expect((await request(app).post('/api/mentoring/mentors/directory-invite').set(as(t.m1)).send({})).status).toBe(403);
  });

  it('invite seulement les mentors qui ne sont pas encore dans l\'annuaire', async () => {
    const res = await request(app).post('/api/mentoring/mentors/directory-invite').set(as(t.ultra)).send({});
    expect(res.status).toBe(200);
    const sentTo = spy.mock.calls.map(([arg]) => arg.to);
    expect(sentTo).toEqual(expect.arrayContaining([EMAILS[0], EMAILS[1]]));
    expect(sentTo).not.toContain(EMAILS[2]);
  });

  it('n\'envoie rien pour un mentor inconnu et ne publie jamais à la place du mentor', async () => {
    expect((await request(app).post('/api/mentoring/mentors/directory-invite').set(as(t.ultra)).send({ mentorId: 'inconnu' })).status).toBe(404);
    const profile = await prisma.mentorProfile.findUnique({ where: { userId: m1.id } });
    expect(profile?.isPublic ?? false).toBe(false);
  });
});
