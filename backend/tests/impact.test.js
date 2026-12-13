const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');
const ImpactService = require('../src/services/impactService');

// Mesure d'impact : une personne n'est comptée qu'une fois, seules les actions concrètes comptent,
// l'équipe est exclue, et seule l'administration consulte les chiffres.
const EMAILS = ['admin@impact.test.com', 'riasec@impact.test.com', 'double@impact.test.com', 'binome@impact.test.com',
  'groupe@impact.test.com', 'attente@impact.test.com', 'mentor@impact.test.com', 'inactif@impact.test.com', 'inscrit@impact.test.com', 'membre@impact.test.com'];
const TAG = '[IMPACT-TEST]';
const since = () => new Date(Date.now() - 30 * 86400000);

describe("Mesure d'impact", () => {
  const u = {}; let adminToken; let before; let formation; let group;

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    await prisma.adminRole.upsert({ where: { name: 'MENTOR_EXPERT' }, update: {}, create: { name: 'MENTOR_EXPERT', description: 'Mentor', isSystem: true, requiresApproval: false } });
    before = await ImpactService.get(since());
    u.admin = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' });
    u.riasec = await createTestUser({ email: EMAILS[1] });
    u.double = await createTestUser({ email: EMAILS[2] });
    u.binome = await createTestUser({ email: EMAILS[3] });
    u.groupe = await createTestUser({ email: EMAILS[4] });
    u.attente = await createTestUser({ email: EMAILS[5] });
    u.mentor = await createTestUser({ email: EMAILS[6], adminRole: 'MENTOR_EXPERT' });
    u.inactif = await createTestUser({ email: EMAILS[7] });
    u.inscrit = await createTestUser({ email: EMAILS[8] });
    u.membre = await createTestUser({ email: EMAILS[9] });
    await prisma.user.update({ where: { id: u.inactif.id }, data: { isActive: false } });
    await prisma.user.update({ where: { id: u.riasec.id }, data: { profileType: 'ETUDIANT' } });
    adminToken = signAccessToken(u.admin);

    const riasec = (userId) => prisma.userSavedData.create({ data: { userId, key: 'lmdt_riasec_result', value: { code: 'RIA' } } });
    await riasec(u.riasec.id);
    await riasec(u.mentor.id); // l'équipe est exclue
    await riasec(u.inactif.id); // compte désactivé : exclu
    // Une personne avec deux actions ne compte qu'une fois
    await riasec(u.double.id);
    formation = await prisma.formation.create({ data: { slug: 'impact-test-formation', title: `${TAG} Formation`, description: 'Description de test suffisante', status: 'PUBLISHED' } });
    const reg = (userId, status) => prisma.formationRegistration.create({ data: { formationId: formation.id, userId, name: 'Test', email: `${userId}@x.test`, status } });
    await reg(u.double.id, 'CONFIRMED');
    await reg(u.inscrit.id, 'PENDING'); // simple demande : pas d'accompagnement
    await prisma.mentorship.create({ data: { mentorId: u.mentor.id, menteeId: u.binome.id, menteeName: 'Binôme', status: 'ACTIVE' } });
    group = await prisma.mentorGroup.create({ data: { title: `${TAG} Groupe`, mentorId: u.mentor.id, createdById: u.mentor.id } });
    await prisma.mentorGroupMember.create({ data: { groupId: group.id, userId: u.groupe.id, status: 'ACTIVE', decidedAt: new Date() } });
    await prisma.mentorGroupMember.create({ data: { groupId: group.id, userId: u.attente.id, status: 'PENDING' } });
  });

  afterAll(async () => {
    await prisma.mentorGroup.deleteMany({ where: { title: { startsWith: TAG } } });
    await prisma.formation.deleteMany({ where: { slug: 'impact-test-formation' } });
    await prisma.mentorship.deleteMany({ where: { mentorId: u.mentor?.id } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('compte chaque personne accompagnée une seule fois, et seulement les actions concrètes', async () => {
    const after = await ImpactService.get(since());
    // riasec, double (2 actions), binome, groupe = 4 personnes ; mentor, inactif, inscrit, attente, membre exclus
    expect(after.funnel.accompanied.total - before.funnel.accompanied.total).toBe(4);
    expect(after.funnel.accompanied.new - before.funnel.accompanied.new).toBe(4);
    const diff = (key) => after.byAction.find((a) => a.key === key).count - before.byAction.find((a) => a.key === key).count;
    expect(diff('riasec')).toBe(2);
    expect(diff('formation')).toBe(1);
    expect(diff('mentoring')).toBe(1);
    expect(diff('group')).toBe(1);
  });

  it('ventile par situation et par mois, y compris « non précisée »', async () => {
    const after = await ImpactService.get(since());
    const count = (r, type) => (r.byProfile.find((p) => p.type === type) || { count: 0 }).count;
    expect(count(after, 'ETUDIANT') - count(before, 'ETUDIANT')).toBe(1);
    expect(count(after, null) - count(before, null)).toBe(3);
    expect(after.byProfile.find((p) => p.type === null).label).toBe('Situation non précisée');
    expect(after.monthly).toHaveLength(12);
    expect(after.monthly[11].count - before.monthly[11].count).toBe(4);
  });

  it('ne dépasse jamais 100 % des inscrits', async () => {
    const r = await ImpactService.get(since());
    expect(r.funnel.accompaniedRate).toBeLessThanOrEqual(1);
    expect(r.funnel.accompaniedRate).toBeGreaterThan(0);
  });

  it("réserve l'API à l'administration", async () => {
    expect((await request(app).get('/api/analytics/impact')).status).toBe(401);
    const member = signAccessToken(u.membre);
    expect([401, 403]).toContain((await request(app).get('/api/analytics/impact').set('Authorization', `Bearer ${member}`)).status);
    const ok = await request(app).get('/api/analytics/impact?days=30').set('Authorization', `Bearer ${adminToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.definition).toHaveLength(4);
    expect(ok.body.data.funnel.accompanied.total).toBeGreaterThanOrEqual(4);
  });

  it('exporte les mêmes chiffres en CSV', async () => {
    const res = await request(app).get('/api/analytics/impact?days=30&format=csv').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('Jeunes accompagnés (total)');
    expect(res.text).toContain('Situation non précisée');
  });
});
