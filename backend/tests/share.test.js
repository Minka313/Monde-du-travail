const request = require('supertest');
const { app } = require('../src/app');
const { prisma } = require('./helpers/fixtures');

// Pages de détail servies avec leurs balises de partage (aperçus, canonique, données structurées)
const SLUG = 'formation-partage-test';
const OPP = 'ressource-partage-test';

describe('Balises de partage des fiches', () => {
  beforeAll(async () => {
    await prisma.formation.deleteMany({ where: { slug: { in: [SLUG, `${SLUG}-brouillon`] } } });
    await prisma.opportunity.deleteMany({ where: { slug: { in: [OPP, `${OPP}-brouillon`] } } });
    await prisma.formation.create({ data: { slug: SLUG, title: 'Prise de parole "avancée" <script>alert(1)</script>', description: 'Apprendre à convaincre et à captiver son auditoire, avec des exercices pratiques.', status: 'PUBLISHED', image: 'https://media.example.org/f.webp' } });
    await prisma.formation.create({ data: { slug: `${SLUG}-brouillon`, title: 'Formation secrète', description: 'Contenu non publié, jamais visible.', status: 'DRAFT' } });
    await prisma.opportunity.create({ data: { slug: OPP, title: 'Bourse de test', organization: 'Fondation Test', category: 'BOURSE', summary: 'Une bourse pour étudier à l\'étranger, sur dossier.', officialUrl: 'https://example.org', status: 'PUBLISHED' } });
    await prisma.opportunity.create({ data: { slug: `${OPP}-brouillon`, title: 'Bourse secrète', organization: 'Fondation Test', category: 'BOURSE', summary: 'Pas encore publiée.', officialUrl: 'https://example.org', status: 'DRAFT' } });
  });

  afterAll(async () => {
    await prisma.formation.deleteMany({ where: { slug: { in: [SLUG, `${SLUG}-brouillon`] } } });
    await prisma.opportunity.deleteMany({ where: { slug: { in: [OPP, `${OPP}-brouillon`] } } });
    await prisma.$disconnect();
  });

  it('une formation publiée reçoit titre, description, image, canonique et données structurées (texte échappé)', async () => {
    const res = await request(app).get(`/formation-detail?slug=${SLUG}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toBeUndefined();
    expect(res.text).toContain(`<link rel="canonical" id="canonicalLink" href="https://lemondedutravail.org/formation-detail?slug=${SLUG}">`);
    expect(res.text).toContain('<meta property="og:image" id="ogImage" content="https://media.example.org/f.webp">');
    expect(res.text).toMatch(/<meta name="description" id="metaDescription" content="Apprendre à convaincre/);
    expect(res.text).toContain('"@type":"Course"');
    // aucune balise injectée par le titre : il est échappé
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    // la page garde son corps et ses scripts
    expect(res.text).toContain('id="fdBtnRegister"');
    // une seule balise <title> et un seul canonique
    expect(res.text.match(/<title/g)).toHaveLength(1);
    expect(res.text.match(/rel="canonical"/g)).toHaveLength(1);
  });

  it('une fiche inconnue, brouillon ou au jeton douteux est servie sans aucune donnée', async () => {
    for (const slug of [`${SLUG}-brouillon`, 'inconnue', '../../etc/passwd', '"><x']) {
      const res = await request(app).get('/formation-detail').query({ slug });
      expect(res.status).toBe(200);
      expect(res.text).not.toContain('Formation secrète');
      expect(res.text).toContain('id="fdBtnRegister"');
    }
    expect((await request(app).get('/formation-detail')).status).toBe(200);
  });

  it('une ressource publiée reçoit ses balises ; un brouillon reste invisible', async () => {
    const ok = await request(app).get(`/ressource?slug=${OPP}`);
    expect(ok.status).toBe(200);
    expect(ok.text).toContain(`href="https://lemondedutravail.org/ressource?slug=${OPP}"`);
    expect(ok.text).toContain('Bourse de test — Ressources');
    const draft = await request(app).get(`/ressource?slug=${OPP}-brouillon`);
    expect(draft.text).not.toContain('Bourse secrète');
  });

  it('une fiche métier reçoit ses balises à partir du catalogue', async () => {
    const res = await request(app).get('/job-detail?slug=developpeur-fullstack');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Développeur Full-stack — Fiche métier');
    expect(res.text).toContain('rel="canonical" id="canonicalLink" href="https://lemondedutravail.org/job-detail?slug=developpeur-fullstack"');
    expect((await request(app).get('/metier?slug=developpeur-fullstack')).status).toBe(200);
  });
});
