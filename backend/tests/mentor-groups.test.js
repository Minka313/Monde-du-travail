const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Mentorat collectif : groupes animés par un mentor, demandes d'adhésion, séances en visio.
const EMAILS = ['pres@mgrp.test.com', 'mentor@mgrp.test.com', 'autre@mgrp.test.com', 'a@mgrp.test.com', 'b@mgrp.test.com', 'c@mgrp.test.com', 'visiteur@mgrp.test.com'];
const TAG = '[MGRP-TEST]';

describe('Mentorat collectif', () => {
  const users = {}; const tokens = {};
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const api = (method, url, who, body) => request(app)[method](`/api/mentor-groups${url}`).set(as(who)).send(body || {});
  const inOneDay = () => new Date(Date.now() + 86400000).toISOString();
  let group;
  const memberOf = async (who) => prisma.mentorGroupMember.findFirst({ where: { groupId: group.id, userId: users[who].id } });

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    // Le rôle mentor n'est pas dans le seed de base
    await prisma.adminRole.upsert({ where: { name: 'MENTOR_EXPERT' }, update: {}, create: { name: 'MENTOR_EXPERT', description: 'Mentor', isSystem: true, requiresApproval: false } });
    users.pres = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN', firstName: 'Awa', lastName: 'Présidente' });
    users.mentor = await createTestUser({ email: EMAILS[1], adminRole: 'MENTOR_EXPERT', firstName: 'Mamadou', lastName: 'Mentor' });
    users.autre = await createTestUser({ email: EMAILS[2], adminRole: 'MENTOR_EXPERT', firstName: 'Autre', lastName: 'Mentor' });
    users.a = await createTestUser({ email: EMAILS[3], firstName: 'Aminata', lastName: 'Diop' });
    users.b = await createTestUser({ email: EMAILS[4], firstName: 'Bassirou', lastName: 'Fall' });
    users.c = await createTestUser({ email: EMAILS[5], firstName: 'Coumba', lastName: 'Sy' });
    users.visiteur = await createTestUser({ email: EMAILS[6], role: 'VISITOR', firstName: 'Visite', lastName: 'Curieuse' });
    Object.keys(users).forEach((k) => { tokens[k] = signAccessToken(users[k]); });
  });

  afterAll(async () => {
    await prisma.meeting.deleteMany({ where: { title: { startsWith: TAG } } });
    await prisma.mentorGroup.deleteMany({ where: { title: { startsWith: TAG } } });
    await prisma.notification.deleteMany({ where: { userId: { in: Object.values(users).map((u) => u.id) } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  it('réserve la création aux mentors et à la Présidence', async () => {
    expect((await api('post', '/', 'a', { title: `${TAG} Non` })).status).toBe(403);
    expect((await request(app).post('/api/mentor-groups').send({ title: `${TAG} Anonyme` })).status).toBe(401);
    expect((await api('post', '/', 'mentor', { title: 'x' })).status).toBe(400);
    expect((await api('post', '/', 'mentor', { title: `${TAG} Trop petit`, capacity: 1 })).status).toBe(400);
  });

  it('un mentor crée son groupe ; la Présidence peut en confier un à un mentor', async () => {
    const res = await api('post', '/', 'mentor', { title: `${TAG} Concours d'ingénieur`, domain: 'Ingénierie', capacity: 2, description: 'Préparation collective' });
    expect(res.status).toBe(201);
    group = res.body.data;
    expect(group.mentor.id).toBe(users.mentor.id);
    expect(group.capacity).toBe(2);
    expect(group.canManage).toBe(true);

    expect((await api('post', '/', 'pres', { title: `${TAG} Sans mentor` })).status).toBe(400);
    const pres = await api('post', '/', 'pres', { title: `${TAG} Confié`, mentorId: users.autre.id });
    expect(pres.status).toBe(201);
    expect(pres.body.data.mentor.id).toBe(users.autre.id);
    expect((await api('post', '/', 'pres', { title: `${TAG} Pas mentor`, mentorId: users.a.id })).status).toBe(400);
  });

  it('les comptes gratuits ne voient ni ne rejoignent les groupes', async () => {
    expect((await api('get', '/', 'visiteur')).status).toBe(403);
    expect((await api('post', `/${group.id}/join`, 'visiteur', {})).status).toBe(403);
  });

  it("un adhérent voit le groupe sans voir les autres membres, et demande à le rejoindre", async () => {
    const list = await api('get', '/', 'a');
    const seen = list.body.data.groups.find((g) => g.id === group.id);
    expect(seen).toBeTruthy();
    expect(seen.members).toBeUndefined();
    expect(seen.canManage).toBe(false);
    expect(list.body.data.canCreate).toBe(false);

    const join = await api('post', `/${group.id}/join`, 'a', { message: 'Je prépare le concours' });
    expect(join.status).toBe(201);
    expect(join.body.data.myStatus).toBe('PENDING');
    expect((await api('post', `/${group.id}/join`, 'a', {})).status).toBe(409);
    expect((await api('post', `/${group.id}/join`, 'mentor', {})).status).toBe(400);
    const alerts = await prisma.notification.findMany({ where: { userId: users.mentor.id, title: { contains: 'Nouvelle demande' } } });
    expect(alerts.length).toBeGreaterThan(0);
  });

  it('seuls le mentor du groupe et la Présidence décident', async () => {
    const m = await memberOf('a');
    const decide = (who, decision) => api('post', `/${group.id}/members/${m.id}/decision`, who, { decision });
    expect((await decide('b', 'ACCEPTED')).status).toBe(403);
    expect((await decide('autre', 'ACCEPTED')).status).toBe(403);
    expect((await decide('mentor', 'PIRATE')).status).toBe(400);
    const ok = await decide('mentor', 'ACCEPTED');
    expect(ok.status).toBe(200);
    expect(ok.body.data.activeCount).toBe(1);
    expect(ok.body.data.members.find((x) => x.userId === users.a.id).status).toBe('ACTIVE');
    expect((await decide('mentor', 'ACCEPTED')).status).toBe(400);
  });

  it('respecte le nombre de places', async () => {
    await api('post', `/${group.id}/join`, 'b', {});
    await api('post', `/${group.id}/join`, 'c', {});
    const b = await memberOf('b'); const c = await memberOf('c');
    expect((await api('post', `/${group.id}/members/${b.id}/decision`, 'pres', { decision: 'ACCEPTED' })).status).toBe(200);
    const full = await api('post', `/${group.id}/members/${c.id}/decision`, 'mentor', { decision: 'ACCEPTED' });
    expect(full.status).toBe(400);
    expect(full.body.message).toMatch(/complet/);
    expect((await api('put', `/${group.id}`, 'mentor', { capacity: 1 })).status).toBe(400);
    expect((await api('put', `/${group.id}`, 'a', { capacity: 5 })).status).toBe(403);
    expect((await api('put', `/${group.id}`, 'mentor', { capacity: 3 })).status).toBe(200);
    expect((await api('post', `/${group.id}/members/${c.id}/decision`, 'mentor', { decision: 'REFUSED' })).status).toBe(200);
    expect((await api('post', `/${group.id}/join`, 'c', {})).status).toBe(403);
  });

  it('planifie une séance en visio invitant les membres actifs seulement', async () => {
    expect((await api('post', `/${group.id}/sessions`, 'a', { startsAt: inOneDay() })).status).toBe(403);
    const res = await api('post', `/${group.id}/sessions`, 'mentor', { startsAt: inOneDay(), topic: 'Maths', durationMinutes: 90 });
    expect(res.status).toBe(201);
    const session = res.body.data.sessions[0];
    expect(session.topic).toBe('Maths');
    expect(session.visioUrl).toMatch(/^\/visio\.html\?reunion=/);

    const invitees = (await prisma.meetingInvitee.findMany({ where: { meetingId: session.meetingId } })).map((i) => i.userId).sort();
    expect(invitees).toEqual([users.a.id, users.b.id].sort());
    // Un membre voit les séances, pas un simple adhérent
    const seenByMember = (await api('get', '/', 'a')).body.data.groups.find((g) => g.id === group.id);
    expect(seenByMember.sessions).toHaveLength(1);
    const seenByOther = (await api('get', '/', 'c')).body.data.groups.find((g) => g.id === group.id);
    expect(seenByOther.sessions).toBeUndefined();
    const notified = await prisma.notification.findMany({ where: { userId: users.a.id, title: { contains: 'Réunion en visio' } } });
    expect(notified.length).toBeGreaterThan(0);
  });

  it('un groupe sans membre ne peut pas planifier de séance', async () => {
    const empty = (await api('post', '/', 'mentor', { title: `${TAG} Vide` })).body.data;
    const res = await api('post', `/${empty.id}/sessions`, 'mentor', { startsAt: inOneDay() });
    expect(res.status).toBe(400);
  });

  it('un membre qui part n\'est plus invité aux séances à venir ; un nouveau membre y est ajouté', async () => {
    const meetingId = (await prisma.mentorGroupSession.findFirst({ where: { groupId: group.id } })).meetingId;
    expect((await api('post', `/${group.id}/leave`, 'b')).body.data.myStatus).toBe('LEFT');
    expect(await prisma.meetingInvitee.count({ where: { meetingId, userId: users.b.id } })).toBe(0);
    expect((await api('post', `/${group.id}/leave`, 'b')).status).toBe(404);

    // Retiré par le mentor, puis nouvelle demande acceptée : invité de nouveau
    await api('post', `/${group.id}/join`, 'b', {});
    const b = await memberOf('b');
    await api('post', `/${group.id}/members/${b.id}/decision`, 'mentor', { decision: 'ACCEPTED' });
    expect(await prisma.meetingInvitee.count({ where: { meetingId, userId: users.b.id } })).toBe(1);
    const removed = await api('post', `/${group.id}/members/${b.id}/decision`, 'mentor', { decision: 'REMOVED' });
    expect(removed.status).toBe(200);
    expect(await prisma.meetingInvitee.count({ where: { meetingId, userId: users.b.id } })).toBe(0);
  });

  it('un groupe fermé n\'accepte plus de demandes et l\'archivage le masque aux autres', async () => {
    expect((await api('put', `/${group.id}`, 'mentor', { status: 'CLOSED' })).status).toBe(200);
    expect((await api('post', `/${group.id}/join`, 'c', {})).status).toBe(400);
    expect((await api('put', `/${group.id}`, 'mentor', { status: 'ARCHIVED' })).status).toBe(200);
    const forC = (await api('get', '/', 'c')).body.data.groups.map((g) => g.id);
    expect(forC).not.toContain(group.id);
    const forMentor = (await api('get', '/', 'mentor')).body.data.groups.map((g) => g.id);
    expect(forMentor).toContain(group.id);
  });
});
