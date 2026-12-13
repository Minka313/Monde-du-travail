const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');
const Freshness = require('../src/services/opportunityFreshnessService');

// Fraîcheur des ressources : rappel du lundi pour les fiches publiées non vérifiées depuis plus de 60 jours.
const EMAILS = ['ultra@fresh.test.com', 'oppadmin@fresh.test.com', 'blogadmin@fresh.test.com'];
const TAG = '[FRESH-TEST]';
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY);
const MONDAY = new Date('2026-12-14T09:00:00Z'); // lundi
const TUESDAY = new Date('2026-12-15T09:00:00Z');

describe('Rappel de fraîcheur des ressources', () => {
  let ultra, oppAdmin, blogAdmin;
  const make = (name, data) => prisma.opportunity.create({
    data: { organization: 'Organisme', category: 'GUIDE', summary: 'Une ressource de test.', status: 'PUBLISHED', ...data, title: `${TAG} ${name}` },
  });
  const reminders = (userId) => prisma.notification.findMany({ where: { userId, dedupeKey: { startsWith: 'OPPORTUNITY:FRESHNESS:' } } });

  beforeAll(async () => {
    ultra = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' });
    oppAdmin = await createTestUser({ email: EMAILS[1], role: 'MEMBER', adminRole: 'ADMIN_OPPORTUNITE' });
    blogAdmin = await createTestUser({ email: EMAILS[2], role: 'MEMBER', adminRole: 'ADMIN_BLOG' });
    await prisma.opportunity.deleteMany({ where: { title: { startsWith: TAG } } });
    await make('Ancienne', { lastVerifiedAt: ago(90) });
    await make('Jamais vérifiée', { lastVerifiedAt: null });
    await make('Récente', { lastVerifiedAt: ago(10) });
    await make('Brouillon ancien', { status: 'DRAFT', lastVerifiedAt: ago(200) });
    await make('Concours clos', { category: 'CONCOURS', lastVerifiedAt: ago(200), deadline: ago(120) });
    await make('Concours clos récurrent', { category: 'CONCOURS', recurring: true, lastVerifiedAt: ago(200), deadline: ago(120) });
    await make('Concours ouvert', { category: 'CONCOURS', lastVerifiedAt: ago(70), deadline: new Date(Date.now() + 20 * DAY) });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { dedupeKey: { startsWith: 'OPPORTUNITY:FRESHNESS:' } } });
    await prisma.opportunity.deleteMany({ where: { title: { startsWith: TAG } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('repère les fiches publiées non vérifiées depuis plus de 60 jours, sauf celles qui sont closes', async () => {
    const names = (await Freshness.findStale()).map((o) => o.title).filter((t) => t.startsWith(TAG)).map((t) => t.replace(`${TAG} `, ''));
    expect(names.sort()).toEqual(['Ancienne', 'Concours clos récurrent', 'Concours ouvert', 'Jamais vérifiée']);
  });

  it('ne rappelle rien en dehors du lundi matin', async () => {
    expect(await Freshness.sendWeeklyReminder(TUESDAY)).toEqual({ stale: 0, sent: 0 });
    expect(await Freshness.sendWeeklyReminder(new Date('2026-12-14T06:00:00Z'))).toEqual({ stale: 0, sent: 0 });
    expect(await reminders(ultra.id)).toHaveLength(0);
  });

  it('prévient la Présidence et les gestionnaires de ressources, pas les autres rôles', async () => {
    const res = await Freshness.sendWeeklyReminder(MONDAY);
    expect(res.stale).toBeGreaterThanOrEqual(4);
    expect(res.sent).toBeGreaterThanOrEqual(2);
    const [mine] = await reminders(ultra.id);
    expect(mine.title).toMatch(/revérifier/);
    expect(mine.message).toMatch(/plus de 60 jours/);
    expect(mine.url).toBe('/admin-frontend/index.html#opportunites');
    expect(await reminders(oppAdmin.id)).toHaveLength(1);
    expect(await reminders(blogAdmin.id)).toHaveLength(0);
  });

  it('n\'envoie qu\'un rappel par personne et par semaine', async () => {
    const again = await Freshness.sendWeeklyReminder(new Date('2026-12-14T15:00:00Z'));
    expect(again.sent).toBe(0);
    expect(await reminders(ultra.id)).toHaveLength(1);
    // La semaine suivante, un nouveau rappel est possible
    const next = await Freshness.sendWeeklyReminder(new Date('2026-12-21T09:00:00Z'));
    expect(next.sent).toBeGreaterThanOrEqual(2);
    expect(await reminders(ultra.id)).toHaveLength(2);
  });

  it('ne dit rien quand tout est à jour', async () => {
    await prisma.opportunity.updateMany({ where: { status: 'PUBLISHED' }, data: { lastVerifiedAt: new Date() } });
    expect(await Freshness.sendWeeklyReminder(new Date('2026-12-28T09:00:00Z'))).toEqual({ stale: 0, sent: 0 });
  });
});
