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
    await prisma.setting.deleteMany({ where: { key: 'mentors.apologySent' } });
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

  it('n\'invite plus un mentor qui a refusé, et le retire de l\'annuaire', async () => {
    spy.mockClear();
    await prisma.mentorProfile.upsert({ where: { userId: m1.id }, update: { isPublic: true }, create: { userId: m1.id, isPublic: true } });
    // refus enregistré par la Présidence (reçu par écrit) : retrait immédiat, aucune invitation ensuite
    expect((await request(app).put(`/api/mentoring/mentors/${m1.id}/directory-decline`).set(as(t.ultra)).send({ declined: true })).status).toBe(200);
    const profile = await prisma.mentorProfile.findUnique({ where: { userId: m1.id } });
    expect(profile).toMatchObject({ isPublic: false });
    expect(profile.directoryDeclinedAt).not.toBeNull();
    await request(app).post('/api/mentoring/mentors/directory-invite').set(as(t.ultra)).send({});
    expect(spy.mock.calls.map(([arg]) => arg.to)).not.toContain(EMAILS[1]);
    const mentors = (await request(app).get('/api/mentoring/mentors').set(as(t.ultra))).body.data;
    expect(mentors.find((m) => m.id === m1.id).directoryDeclined).toBe(true);
    // un mentor ordinaire ne peut pas enregistrer un refus à la place d'un autre
    expect((await request(app).put(`/api/mentoring/mentors/${m2.id}/directory-decline`).set(as(t.m1)).send({ declined: true })).status).toBe(403);
  });

  it('permet au mentor de refuser lui-même, puis d\'accepter plus tard', async () => {
    const refuse = await request(app).put('/api/mentoring/profile').set(as(t.m1)).send({ directoryDeclined: true });
    expect(refuse.status).toBe(200);
    expect(refuse.body.data.directoryDeclined).toBe(true);
    const ctx = (await request(app).get('/api/mentoring/context').set(as(t.m1))).body.data;
    expect(ctx).toMatchObject({ directoryDeclined: true, profilePublic: false });
    const accept = await request(app).put('/api/mentoring/profile').set(as(t.m1))
      .send({ headline: 'Ingénieur', domains: 'BTP', bio: 'Je travaille sur les chantiers.', isPublic: true });
    expect(accept.status).toBe(200);
    expect((await prisma.mentorProfile.findUnique({ where: { userId: m1.id } })).directoryDeclinedAt).toBeNull();
  });

  it('n\'envoie rien pour un mentor inconnu et ne publie jamais à la place du mentor', async () => {
    expect((await request(app).post('/api/mentoring/mentors/directory-invite').set(as(t.ultra)).send({ mentorId: 'inconnu' })).status).toBe(404);
    // l'invitation précédente n'a rien publié : la Présidence n'a jamais donné d'accord à la place de qui que ce soit
    const profile = await prisma.mentorProfile.findUnique({ where: { userId: ultra.id } });
    expect(profile?.isPublic ?? false).toBe(false);
  });

  it('envoie la lettre d\'excuses une seule fois par mentor choisi', async () => {
    const apology = jest.spyOn(EmailService, 'notifyMentorApology').mockResolvedValue({ success: true });
    const post = (token, body) => request(app).post('/api/mentoring/mentors/apology-email').set(as(token)).send(body);
    expect((await post(t.m1, { mentorIds: [m1.id] })).status).toBe(403);
    expect((await post(t.ultra, { mentorIds: ['inconnu'] })).status).toBe(404);
    expect((await post(t.ultra, { mentorIds: [] })).status).toBe(400);

    const first = await post(t.ultra, { mentorIds: [m1.id, m2.id] });
    expect(first.body.data).toMatchObject({ sent: 2, already: 0, failed: 0 });
    // second clic, même choix + un autre : personne ne reçoit la lettre deux fois
    const second = await post(t.ultra, { mentorIds: [m1.id, ultra.id] });
    expect(second.body.data).toMatchObject({ sent: 1, already: 1, failed: 0 });
    expect(apology.mock.calls.map(([a]) => a.to).sort()).toEqual([EMAILS[0], EMAILS[1], EMAILS[2]].sort());

    const list = (await request(app).get('/api/mentoring/mentors').set(as(t.ultra))).body.data;
    expect(list.every((m) => m.apologySentAt)).toBe(true);
    apology.mockRestore();
  });

  it('libère le mentor si l\'envoi échoue, pour pouvoir réessayer', async () => {
    await prisma.setting.deleteMany({ where: { key: 'mentors.apologySent' } });
    const apology = jest.spyOn(EmailService, 'notifyMentorApology').mockResolvedValueOnce({ success: false, error: 'panne' }).mockResolvedValue({ success: true });
    const post = () => request(app).post('/api/mentoring/mentors/apology-email').set(as(t.ultra)).send({ mentorIds: [m1.id] });
    expect((await post()).body.data).toMatchObject({ sent: 0, failed: 1 });
    expect((await post()).body.data).toMatchObject({ sent: 1, failed: 0 });
    apology.mockRestore();
  });
});
