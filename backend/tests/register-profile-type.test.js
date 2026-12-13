const request = require('supertest');
const { app } = require('../src/app');
const { cleanupTestUsers, prisma } = require('./helpers/fixtures');
const EmailService = require('../src/services/emailService');

// La situation (lycéen, étudiant...) est facultative à l'inscription et ne peut prendre que des valeurs connues.
const EMAILS = ['avec@regtype.test.com', 'sans@regtype.test.com', 'membre@regtype.test.com', 'invalide@regtype.test.com'];
const base = { password: 'MotDePasse123', firstName: 'Awa', lastName: 'Diop' };

describe("Situation à l'inscription", () => {
  beforeAll(async () => { await cleanupTestUsers(EMAILS); });
  beforeEach(() => { jest.spyOn(EmailService, 'sendMail').mockResolvedValue({ success: true }); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await cleanupTestUsers(EMAILS); await prisma.$disconnect(); });

  const typeOf = async (email) => (await prisma.user.findUnique({ where: { email }, select: { profileType: true } })).profileType;

  it('enregistre la situation choisie pour un compte gratuit', async () => {
    const res = await request(app).post('/api/auth/register-visitor').send({ ...base, email: EMAILS[0], profileType: 'ETUDIANT' });
    expect(res.status).toBe(201);
    expect(await typeOf(EMAILS[0])).toBe('ETUDIANT');
  });

  it('laisse la situation vide quand elle n\'est pas renseignée', async () => {
    const res = await request(app).post('/api/auth/register-visitor').send({ ...base, email: EMAILS[1] });
    expect(res.status).toBe(201);
    expect(await typeOf(EMAILS[1])).toBeNull();
  });

  it('enregistre aussi la situation lors d\'une demande d\'adhésion', async () => {
    const res = await request(app).post('/api/auth/register').send({ ...base, email: EMAILS[2], profileType: 'ENTREPRENEUR' });
    expect(res.status).toBe(201);
    expect(await typeOf(EMAILS[2])).toBe('ENTREPRENEUR');
  });

  it('refuse une situation inconnue', async () => {
    const res = await request(app).post('/api/auth/register-visitor').send({ ...base, email: EMAILS[3], profileType: 'PIRATE' });
    expect(res.status).toBe(400);
    expect(await prisma.user.count({ where: { email: EMAILS[3] } })).toBe(0);
  });
});
