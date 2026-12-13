const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Suivi d'un mentorat par objectifs et étapes : droits, état dérivé des étapes, notifications.
const EMAILS = ['pres@mgoal.test.com', 'mentor@mgoal.test.com', 'mentee@mgoal.test.com', 'autre@mgoal.test.com'];

describe('Suivi du mentorat par objectifs', () => {
  const users = {}; const tokens = {};
  let mentorship;
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const api = (method, url, who, body) => request(app)[method](`/api/mentorship-goals${url}`).set(as(who)).send(body || {});
  const notifs = (who) => prisma.notification.findMany({ where: { userId: users[who].id }, orderBy: { createdAt: 'desc' } });

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    await prisma.adminRole.upsert({ where: { name: 'MENTOR_EXPERT' }, update: {}, create: { name: 'MENTOR_EXPERT', description: 'Mentor', isSystem: true, requiresApproval: false } });
    users.pres = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN' });
    users.mentor = await createTestUser({ email: EMAILS[1], adminRole: 'MENTOR_EXPERT', firstName: 'Mamadou', lastName: 'Mentor' });
    users.mentee = await createTestUser({ email: EMAILS[2], firstName: 'Aminata', lastName: 'Diop' });
    users.autre = await createTestUser({ email: EMAILS[3] });
    Object.keys(users).forEach((k) => { tokens[k] = signAccessToken(users[k]); });
    mentorship = await prisma.mentorship.create({ data: { mentorId: users.mentor.id, menteeId: users.mentee.id, menteeName: 'Aminata Diop' } });
  });

  afterAll(async () => {
    await prisma.mentorship.deleteMany({ where: { id: mentorship.id } });
    await prisma.notification.deleteMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('refuse les anonymes et les personnes étrangères au binôme', async () => {
    expect((await request(app).get(`/api/mentorship-goals/mentorships/${mentorship.id}`)).status).toBe(401);
    expect((await api('get', `/mentorships/${mentorship.id}`, 'autre')).status).toBe(403);
    expect((await api('post', `/mentorships/${mentorship.id}`, 'autre', { title: 'Intrusion' })).status).toBe(403);
    expect((await api('get', '/mentorships/inconnu', 'mentor')).status).toBe(404);
  });

  let goal;
  it('le mentor crée un objectif avec étapes et prévient le mentoré', async () => {
    expect((await api('post', `/mentorships/${mentorship.id}`, 'mentor', { title: 'ab' })).status).toBe(400);
    const res = await api('post', `/mentorships/${mentorship.id}`, 'mentor', { title: 'Choisir ma filière', description: 'Après le bac', steps: ['Passer le test RIASEC', 'Voir 3 fiches métiers', 'Parler à un pro'] });
    expect(res.status).toBe(201);
    goal = res.body.data;
    expect(goal.status).toBe('TODO');
    expect(goal.stepsTotal).toBe(3);
    expect(goal.percent).toBe(0);
    expect(goal.canEdit).toBe(true);
    const n = await notifs('mentee');
    expect(n.some((x) => x.title.includes('Nouvel objectif'))).toBe(true);
    expect((await notifs('mentor')).length).toBe(0);
  });

  it('le mentoré voit l\'objectif et coche les étapes : l\'état suit la progression', async () => {
    const list = await api('get', `/mentorships/${mentorship.id}`, 'mentee');
    expect(list.status).toBe(200);
    expect(list.body.data.goals).toHaveLength(1);
    expect(list.body.data.goals[0].canEdit).toBe(false);

    const [s1, s2, s3] = goal.steps;
    let res = await api('put', `/steps/${s1.id}`, 'mentee', { done: true });
    expect(res.body.data.status).toBe('DOING');
    expect(res.body.data.percent).toBe(33);
    await api('put', `/steps/${s2.id}`, 'mentee', { done: true });
    res = await api('put', `/steps/${s3.id}`, 'mentee', { done: true });
    expect(res.body.data.status).toBe('DONE');
    expect(res.body.data.percent).toBe(100);
    expect(res.body.data.completedAt).toBeTruthy();
    expect((await notifs('mentor')).some((x) => x.title.includes('Objectif atteint'))).toBe(true);

    // Décocher une étape rouvre l'objectif
    res = await api('put', `/steps/${s3.id}`, 'mentee', { done: false });
    expect(res.body.data.status).toBe('DOING');
    expect(res.body.data.completedAt).toBeNull();
  });

  it('ajouter une étape à un objectif atteint le rouvre', async () => {
    const [, , s3] = goal.steps;
    await api('put', `/steps/${s3.id}`, 'mentee', { done: true });
    const res = await api('post', `/${goal.id}/steps`, 'mentor', { title: 'Déposer mon dossier' });
    expect(res.status).toBe(201);
    expect(res.body.data.stepsTotal).toBe(4);
    expect(res.body.data.status).toBe('DOING');
  });

  it('seuls l\'auteur, le mentor et la Présidence modifient ou suppriment un objectif', async () => {
    expect((await api('put', `/${goal.id}`, 'mentee', { title: 'Autre titre' })).status).toBe(403);
    expect((await api('delete', `/${goal.id}`, 'mentee')).status).toBe(403);
    // Le mentoré peut changer l'état (participation)
    const st = await api('put', `/${goal.id}`, 'mentee', { status: 'DOING' });
    expect(st.status).toBe(200);
    expect((await api('put', `/${goal.id}`, 'autre', { status: 'DONE' })).status).toBe(403);
    const edit = await api('put', `/${goal.id}`, 'mentor', { title: 'Choisir ma filière et mon école', targetDate: '2027-06-30' });
    expect(edit.status).toBe(200);
    expect(edit.body.data.title).toBe('Choisir ma filière et mon école');
    expect((await api('put', `/${goal.id}`, 'mentor', { targetDate: 'pas une date' })).status).toBe(400);
    expect((await api('put', `/${goal.id}`, 'mentor', { status: 'AUTRE' })).status).toBe(400);
  });

  it('le mentoré propose son propre objectif et peut le supprimer', async () => {
    const mine = await api('post', `/mentorships/${mentorship.id}`, 'mentee', { title: 'Préparer mon CV' });
    expect(mine.status).toBe(201);
    expect(mine.body.data.canEdit).toBe(true);
    expect((await notifs('mentor')).some((x) => x.title.includes('Nouvel objectif'))).toBe(true);
    expect((await api('delete', `/${mine.body.data.id}`, 'mentee')).status).toBe(200);
    expect(await prisma.mentorshipGoal.count({ where: { id: mine.body.data.id } })).toBe(0);
  });

  it('le résumé apparaît dans les tableaux du mentor et du mentoré', async () => {
    const mentor = await request(app).get('/api/mentoring/context').set(as('mentor'));
    const card = mentor.body.data.mentorships.find((m) => m.id === mentorship.id);
    expect(card.objectives).toEqual({ total: 1, done: 0 });
    const mentee = await request(app).get('/api/mentoring/me').set(as('mentee'));
    expect(mentee.body.data.mentorships.find((m) => m.id === mentorship.id).objectives.total).toBe(1);
  });

  it('la Présidence peut tout voir et tout gérer', async () => {
    expect((await api('get', `/mentorships/${mentorship.id}`, 'pres')).body.data.goals).toHaveLength(1);
    expect((await api('post', `/${goal.id}/steps`, 'pres', { title: 'Étape de la Présidence' })).status).toBe(201);
  });

  it('un accompagnement terminé reste lisible mais n\'est plus modifiable', async () => {
    await prisma.mentorship.update({ where: { id: mentorship.id }, data: { status: 'ENDED' } });
    const list = await api('get', `/mentorships/${mentorship.id}`, 'mentee');
    expect(list.body.data.readOnly).toBe(true);
    expect((await api('post', `/mentorships/${mentorship.id}`, 'mentor', { title: 'Trop tard' })).status).toBe(400);
    expect((await api('put', `/steps/${goal.steps[0].id}`, 'mentee', { done: false })).status).toBe(400);
    await prisma.mentorship.update({ where: { id: mentorship.id }, data: { status: 'ACTIVE' } });
  });

  it('limite le nombre d\'objectifs en cours et d\'étapes', async () => {
    const created = [];
    for (let i = 0; i < 11; i += 1) {
      const r = await api('post', `/mentorships/${mentorship.id}`, 'mentor', { title: `Objectif de test ${i}` });
      if (r.status === 201) created.push(r.body.data.id);
    }
    // 1 objectif existant (en cours) + 11 = 12 : le suivant est refusé
    expect((await api('post', `/mentorships/${mentorship.id}`, 'mentor', { title: 'Un de trop' })).status).toBe(400);
    expect((await api('post', `/mentorships/${mentorship.id}`, 'mentor', { title: 'Beaucoup trop', steps: Array(16).fill('Étape') })).status).toBe(400);
  });

  it('supprimer le binôme supprime ses objectifs et étapes', async () => {
    await prisma.mentorship.delete({ where: { id: mentorship.id } });
    expect(await prisma.mentorshipGoal.count({ where: { mentorshipId: mentorship.id } })).toBe(0);
    expect(await prisma.mentorshipStep.count({ where: { goalId: goal.id } })).toBe(0);
    mentorship = await prisma.mentorship.create({ data: { mentorId: users.mentor.id, menteeId: users.mentee.id, menteeName: 'Aminata Diop' } });
  });
});
