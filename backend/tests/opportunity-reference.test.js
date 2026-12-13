const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');
const { computePhase, CATEGORIES } = require('../src/services/opportunityService');

// Guides et documents (rubrique Ressources) : pas d'échéance, jamais « ouverts » ni « clôturés »,
// mais toujours sourcés et vérifiés avant publication.
const EMAILS = ['admin@oppref.test.com'];
const TAG = '[OPP-REF-TEST]';

describe('Ressources permanentes : guides et documents', () => {
  let token;
  const auth = (r) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    token = signAccessToken(await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' }));
  });
  afterAll(async () => {
    await prisma.opportunity.deleteMany({ where: { title: { startsWith: TAG } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  const make = (extra) => auth(request(app).post('/api/opportunities')).send({
    title: `${TAG} Guide`, organization: 'Le Monde du Travail', category: 'GUIDE',
    summary: 'Comment constituer un dossier de bourse, étape par étape.', ...extra,
  });

  it('connaît les catégories GUIDE et DOCUMENT', () => {
    expect(CATEGORIES).toEqual(expect.arrayContaining(['GUIDE', 'DOCUMENT']));
  });

  it('calcule la phase REFERENCE, même avec une date limite dépassée', () => {
    const past = new Date(Date.now() - 86400000 * 30);
    expect(computePhase({ category: 'GUIDE', deadline: past })).toBe('REFERENCE');
    expect(computePhase({ category: 'DOCUMENT' })).toBe('REFERENCE');
    expect(computePhase({ category: 'BOURSE', deadline: past })).toBe('CLOSED');
  });

  it('exige encore un lien officiel vérifié pour publier un guide', async () => {
    const created = await make({});
    expect(created.status).toBe(201);
    const refused = await auth(request(app).post(`/api/opportunities/${created.body.data.id}/publish`));
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/lien officiel/);
  });

  it('publie un guide et un document, visibles en phase REFERENCE avec leur filtre', async () => {
    const guide = (await make({ officialUrl: 'https://example.org/guide-bourses', markVerified: true, title: `${TAG} Guide publié` })).body.data;
    const doc = (await make({ category: 'DOCUMENT', officialUrl: 'https://example.org/modele-cv.pdf', markVerified: true, title: `${TAG} Modèle de CV` })).body.data;
    expect((await auth(request(app).post(`/api/opportunities/${guide.id}/publish`))).status).toBe(200);
    expect((await auth(request(app).post(`/api/opportunities/${doc.id}/publish`))).status).toBe(200);

    const res = await request(app).get('/api/opportunities').query({ category: 'GUIDE' });
    expect(res.status).toBe(200);
    const titles = res.body.data.map((o) => o.title);
    expect(titles).toContain(`${TAG} Guide publié`);
    expect(titles).not.toContain(`${TAG} Modèle de CV`);
    expect(res.body.data.find((o) => o.title === `${TAG} Guide publié`).phase).toBe('REFERENCE');

    const refs = await request(app).get('/api/opportunities').query({ phase: 'REFERENCE' });
    expect(refs.status).toBe(200);
    expect(refs.body.data.map((o) => o.title)).toEqual(expect.arrayContaining([`${TAG} Guide publié`, `${TAG} Modèle de CV`]));
  });

  it('refuse une catégorie inconnue', async () => {
    expect((await make({ category: 'BLOG' })).status).toBe(400);
  });
});
