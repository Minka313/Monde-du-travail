const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');
const OutcomeService = require('../src/services/outcomeService');
const ImpactService = require('../src/services/impactService');

// Suivi de résultats : déclaratif, privé, jamais pour un guide, relancé une seule fois, agrégé sans l'équipe.
const EMAILS = ['a@out.test.com', 'b@out.test.com', 'mentor@out.test.com', 'visiteur@out.test.com'];
const TAG = '[OUT-TEST]';
const base = { organization: 'Organisme de test', summary: 'Annonce de test pour le suivi de résultats.', status: 'PUBLISHED', officialUrl: 'https://example.org/x', lastVerifiedAt: new Date() };

describe('Suivi de résultats', () => {
  const u = {}; const tokens = {};
  let bourse; let guide; let brouillon; let passee;
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const put = (who, id, body) => request(app).put(`/api/me/outcomes/${id}`).set(as(who)).send(body);

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    await prisma.adminRole.upsert({ where: { name: 'MENTOR_EXPERT' }, update: {}, create: { name: 'MENTOR_EXPERT', description: 'Mentor', isSystem: true, requiresApproval: false } });
    u.a = await createTestUser({ email: EMAILS[0] });
    u.b = await createTestUser({ email: EMAILS[1] });
    u.mentor = await createTestUser({ email: EMAILS[2], adminRole: 'MENTOR_EXPERT' });
    u.visiteur = await createTestUser({ email: EMAILS[3], role: 'VISITOR' });
    Object.keys(u).forEach((k) => { tokens[k] = signAccessToken(u[k]); });
    bourse = await prisma.opportunity.create({ data: { ...base, title: `${TAG} Bourse`, category: 'BOURSE', slug: 'out-test-bourse', deadline: new Date(Date.now() + 30 * 86400000) } });
    guide = await prisma.opportunity.create({ data: { ...base, title: `${TAG} Guide`, category: 'GUIDE', slug: 'out-test-guide' } });
    brouillon = await prisma.opportunity.create({ data: { ...base, title: `${TAG} Brouillon`, category: 'CONCOURS', slug: 'out-test-brouillon', status: 'DRAFT' } });
    passee = await prisma.opportunity.create({ data: { ...base, title: `${TAG} Concours passé`, category: 'CONCOURS', slug: 'out-test-passe', deadline: new Date(Date.now() - 5 * 86400000) } });
  });

  afterAll(async () => {
    await prisma.opportunity.deleteMany({ where: { title: { startsWith: TAG } } });
    await prisma.notification.deleteMany({ where: { dedupeKey: { startsWith: 'outcome-followup:' } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('exige d\'être connecté', async () => {
    expect((await request(app).get('/api/me/outcomes')).status).toBe(401);
    expect((await request(app).put(`/api/me/outcomes/${bourse.id}`).send({ status: 'APPLIED' })).status).toBe(401);
  });

  it('enregistre, met à jour et efface la réponse d\'un jeune (comptes gratuits compris)', async () => {
    const first = await put('a', bourse.id, { status: 'APPLIED' });
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('APPLIED');
    const second = await put('a', bourse.id, { status: 'SUCCEEDED', clubHelped: 'YES' });
    expect(second.body.data.clubHelped).toBe('YES');
    expect(await prisma.opportunityOutcome.count({ where: { userId: u.a.id, opportunityId: bourse.id } })).toBe(1);
    expect((await put('visiteur', bourse.id, { status: 'APPLIED' })).status).toBe(200);

    const list = await request(app).get('/api/me/outcomes').set(as('a'));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].opportunity.title).toBe(`${TAG} Bourse`);
    // Privé : l'autre jeune ne voit pas cette réponse
    expect((await request(app).get('/api/me/outcomes').set(as('b'))).body.data).toHaveLength(0);

    expect((await request(app).delete(`/api/me/outcomes/${bourse.id}`).set(as('a'))).status).toBe(200);
    expect((await request(app).get('/api/me/outcomes').set(as('a'))).body.data).toHaveLength(0);
  });

  it('refuse les valeurs invalides, les guides, les brouillons et les annonces inconnues', async () => {
    expect((await put('a', bourse.id, { status: 'GAGNE' })).status).toBe(400);
    expect((await put('a', bourse.id, { status: 'APPLIED', clubHelped: 'PEUT-ETRE' })).status).toBe(400);
    expect((await put('a', guide.id, { status: 'APPLIED' })).status).toBe(400);
    expect((await put('a', brouillon.id, { status: 'APPLIED' })).status).toBe(404);
    expect((await put('a', 'inconnu', { status: 'APPLIED' })).status).toBe(404);
  });

  it("n'enregistre pas l'avis sur le club quand le jeune n'a pas candidaté", async () => {
    const res = await put('a', bourse.id, { status: 'DID_NOT_APPLY', clubHelped: 'YES' });
    expect(res.body.data.clubHelped).toBeNull();
  });

  it("agrège les résultats sans compter l'équipe, et les déclare comme tels", async () => {
    const before = (await ImpactService.get(new Date(Date.now() - 30 * 86400000))).outcomes;
    await put('a', bourse.id, { status: 'SUCCEEDED', clubHelped: 'YES' });
    await put('b', bourse.id, { status: 'NOT_SELECTED', clubHelped: 'PARTLY' });
    await put('mentor', bourse.id, { status: 'SUCCEEDED', clubHelped: 'YES' }); // équipe : exclue
    const after = (await ImpactService.get(new Date(Date.now() - 30 * 86400000))).outcomes;
    expect(after.succeeded - before.succeeded).toBe(1);
    expect(after.notSelected - before.notSelected).toBe(1);
    expect(after.applied - before.applied).toBe(2);
    expect(after.peopleSucceeded - before.peopleSucceeded).toBe(1);
    expect(after.clubHelpedSuccess.yes - before.clubHelpedSuccess.yes).toBe(1);
    expect(after.successRate).toBeGreaterThan(0);
    const csv = ImpactService.toCsv(await ImpactService.get(new Date(Date.now() - 30 * 86400000)));
    expect(csv).toContain('Résultats déclarés par les jeunes (non vérifiés)');
  });

  it('relance une seule fois les jeunes qui suivaient une annonce clôturée sans réponse', async () => {
    await prisma.userSavedData.create({ data: { userId: u.a.id, key: 'opp:favorites', value: [passee.id] } });
    await prisma.userSavedData.create({ data: { userId: u.b.id, key: 'opp:favorites', value: [passee.id] } });
    await put('b', passee.id, { status: 'APPLIED' }); // a déjà répondu : pas de relance

    const first = await OutcomeService.sendFollowUps();
    expect(first.sent).toBe(1);
    const mails = await prisma.notification.findMany({ where: { dedupeKey: { startsWith: 'outcome-followup:' } } });
    expect(mails).toHaveLength(1);
    expect(mails[0].userId).toBe(u.a.id);
    expect(mails[0].url).toContain('/ressource?slug=out-test-passe#outcome');

    const second = await OutcomeService.sendFollowUps();
    expect(second.sent).toBe(0);
  });

  it('ne relance pas avant 3 jours ni après 21 jours', async () => {
    await prisma.notification.deleteMany({ where: { dedupeKey: { startsWith: 'outcome-followup:' } } });
    await prisma.opportunity.update({ where: { id: passee.id }, data: { deadline: new Date(Date.now() - 1 * 86400000) } });
    expect((await OutcomeService.sendFollowUps()).sent).toBe(0);
    await prisma.opportunity.update({ where: { id: passee.id }, data: { deadline: new Date(Date.now() - 40 * 86400000) } });
    expect((await OutcomeService.sendFollowUps()).sent).toBe(0);
  });
});
