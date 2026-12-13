const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Annuaire public des mentors : seuls les mentors consentants (isPublic) apparaissent, sans coordonnées.
const EMAILS = ['pub@mdir.test.com', 'prive@mdir.test.com', 'membre@mdir.test.com'];

describe('Annuaire public des mentors et type de profil', () => {
  let pub, prive, membre, t;
  const as = (token) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    pub = await createTestUser({ email: EMAILS[0], firstName: 'Fatou', lastName: 'Ndiaye' });
    prive = await createTestUser({ email: EMAILS[1], firstName: 'Omar', lastName: 'Ba' });
    membre = await createTestUser({ email: EMAILS[2] });
    const role = await prisma.adminRole.upsert({
      where: { name: 'MENTOR_EXPERT' }, update: {},
      create: { name: 'MENTOR_EXPERT', description: 'Mentor', isSystem: true, requiresApproval: false },
    });
    for (const u of [pub, prive]) {
      await prisma.userAdminRole.create({ data: { userId: u.id, adminRoleId: role.id, status: 'APPROVED', reviewedAt: new Date() } });
    }
    await prisma.mentorProfile.create({ data: { userId: prive.id, headline: 'Juriste', domains: 'Droit', bio: 'Présentation', isPublic: false } });
    t = { pub: signAccessToken(pub), membre: signAccessToken(membre) };
  });

  afterAll(async () => {
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  test('un mentor ne peut pas se rendre public avec un profil incomplet', async () => {
    const res = await request(app).put('/api/mentoring/profile').set(as(t.pub)).send({ isPublic: true });
    expect(res.status).toBe(400);
  });

  test('un mentor consentant apparaît dans l’annuaire, sans coordonnées', async () => {
    const put = await request(app).put('/api/mentoring/profile').set(as(t.pub))
      .send({ headline: 'Ingénieure BTP', domains: 'BTP, génie civil', bio: 'J’accompagne les étudiants.', isPublic: true });
    expect(put.status).toBe(200);
    expect(put.body.data.isPublic).toBe(true);

    const res = await request(app).get('/api/mentors');
    expect(res.status).toBe(200);
    const names = res.body.data.map((m) => m.fullName);
    expect(names).toContain('Fatou Ndiaye');
    expect(names).not.toContain('Omar Ba');
    const me = res.body.data.find((m) => m.fullName === 'Fatou Ndiaye');
    expect(JSON.stringify(me)).not.toMatch(/@|email|phone/i);
  });

  test('la recherche par domaine filtre les mentors', async () => {
    const hit = await request(app).get('/api/mentors').query({ domain: 'génie civil' });
    expect(hit.body.data.map((m) => m.fullName)).toContain('Fatou Ndiaye');
    const miss = await request(app).get('/api/mentors').query({ domain: 'astronomie' });
    expect(miss.body.data.map((m) => m.fullName)).not.toContain('Fatou Ndiaye');
  });

  test('retirer son consentement retire le mentor de l’annuaire', async () => {
    await request(app).put('/api/mentoring/profile').set(as(t.pub)).send({ isPublic: false });
    const res = await request(app).get('/api/mentors');
    expect(res.body.data.map((m) => m.fullName)).not.toContain('Fatou Ndiaye');
  });

  test('le membre choisit sa situation, et une valeur inconnue est refusée', async () => {
    const ok = await request(app).put('/api/me/profile').set(as(t.membre)).send({ profileType: 'ETUDIANT' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.profileType).toBe('ETUDIANT');
    const get = await request(app).get('/api/me/profile').set(as(t.membre));
    expect(get.body.data.profileType).toBe('ETUDIANT');
    const bad = await request(app).put('/api/me/profile').set(as(t.membre)).send({ profileType: 'PIRATE' });
    expect(bad.status).toBe(400);
  });

  test('le profil membre exige d’être connecté', async () => {
    expect((await request(app).get('/api/me/profile')).status).toBe(401);
  });
});
