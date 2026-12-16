const request = require('supertest');
const { app } = require('../src/app');
const { signAccessToken } = require('../src/utils/tokens');
const { createTestUser, cleanupTestUsers, prisma } = require('./helpers/fixtures');

// Groupes du Salon : visibilité (ouvert / proposé / caché), demandes d'adhésion validées par les admins du groupe,
// nomination et révocation des admins, blocage, comptes gratuits, appels, chat en direct et synchronisation des annonces.
const EMAILS = ['pres@groupes.test.com', 'admin@groupes.test.com', 'mentor@groupes.test.com', 'adm1@groupes.test.com', 'membre@groupes.test.com', 'gratuit@groupes.test.com', 'autre@groupes.test.com'];
const TAG = '[GROUPES-TEST]';

describe('Groupes du Salon', () => {
  const users = {};
  const tokens = {};
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const get = (url, who) => request(app).get(`/api/salon${url}`).set(as(who));
  const send = (method, url, who, body) => request(app)[method](`/api/salon${url}`).set(as(who)).send(body || {});
  const listFor = async (who, id) => (await get('/channels', who)).body.data.channels.find((c) => c.id === id);
  const calm = () => prisma.chatMessage.updateMany({ where: { createdAt: { gt: new Date(Date.now() - 20000) } }, data: { createdAt: new Date(Date.now() - 60000) } });
  let proposed; let hidden;

  beforeAll(async () => {
    await cleanupTestUsers(EMAILS);
    users.pres = await createTestUser({ email: EMAILS[0], role: 'ULTRA_ADMIN', firstName: 'Awa', lastName: 'Présidente' });
    users.admin = await createTestUser({ email: EMAILS[1], role: 'ADMIN', firstName: 'Cheikh', lastName: 'Admin' });
    users.mentor = await createTestUser({ email: EMAILS[2], adminRole: 'MENTOR_EXPERT', firstName: 'Mamadou', lastName: 'Mentor' });
    users.adm1 = await createTestUser({ email: EMAILS[3], firstName: 'Khady', lastName: 'Gestionnaire' });
    users.membre = await createTestUser({ email: EMAILS[4], firstName: 'Moussa', lastName: 'Diallo' });
    users.gratuit = await createTestUser({ email: EMAILS[5], role: 'VISITOR', firstName: 'Fanta', lastName: 'Gratuite' });
    users.autre = await createTestUser({ email: EMAILS[6], firstName: 'Ibrahima', lastName: 'Sow' });
    Object.keys(users).forEach((k) => { tokens[k] = signAccessToken(users[k]); });
    await get('/channels', 'membre'); // salons de départ
  });

  afterAll(async () => {
    const ids = Object.values(users).map((u) => u.id);
    const posts = await prisma.post.findMany({ where: { authorId: { in: ids } }, select: { id: true } });
    await prisma.chatMessage.deleteMany({ where: { OR: [{ authorId: { in: ids } }, { postId: { in: posts.map((p) => p.id) } }] } });
    await prisma.meeting.deleteMany({ where: { createdById: { in: ids } } });
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.chatChannel.deleteMany({ where: { name: { startsWith: TAG } } });
    await cleanupTestUsers(EMAILS);
    await prisma.$disconnect();
  });

  describe('création et visibilité', () => {
    it('laisse un mentor créer un groupe proposé dont il devient admin, mais pas un salon ouvert à tous', async () => {
      expect((await send('post', '/channels', 'membre', { name: `${TAG} Non`, visibility: 'LISTED' })).status).toBe(403);
      expect((await send('post', '/channels', 'mentor', { name: `${TAG} Ouvert`, visibility: 'OPEN' })).status).toBe(403);
      const res = await send('post', '/channels', 'mentor', { name: `${TAG} Concours ENA`, visibility: 'LISTED', domain: 'Concours', capacity: 2, description: 'Préparer le concours' });
      expect(res.status).toBe(201);
      proposed = res.body.data;
      expect(proposed).toMatchObject({ visibility: 'LISTED', isPrivate: true, capacity: 2 });
      const mine = await listFor('mentor', proposed.id);
      expect(mine).toMatchObject({ isMember: true, myRole: 'ADMIN', canManage: true, canRead: true, canPost: true });
    });

    it('propose le groupe à tout compte connecté, compte gratuit compris, sans en ouvrir les messages', async () => {
      const seen = await listFor('gratuit', proposed.id);
      expect(seen).toMatchObject({ canRead: false, canPost: false, canRequest: true, isMember: false, unread: 0 });
      expect((await listFor('autre', proposed.id))).toMatchObject({ canRead: false, canRequest: true });
      expect((await get(`/channels/${proposed.id}/messages`, 'gratuit')).status).toBe(403);
      expect((await send('post', `/channels/${proposed.id}/messages`, 'autre', { body: 'Je passe' })).status).toBe(403);
      expect((await get(`/channels/${proposed.id}/people`, 'gratuit')).status).toBe(403);
      expect((await get(`/channels/${proposed.id}/members`, 'autre')).status).toBe(403);
    });

    it('cache un groupe : introuvable pour les autres, visible de la Présidence et des administrateurs', async () => {
      const res = await send('post', '/channels', 'pres', { name: `${TAG} Cercle`, visibility: 'HIDDEN', memberIds: [users.membre.id] });
      expect(res.status).toBe(201);
      hidden = res.body.data;
      expect(await listFor('autre', hidden.id)).toBeUndefined();
      expect(await listFor('gratuit', hidden.id)).toBeUndefined();
      expect(await listFor('mentor', hidden.id)).toBeUndefined();
      expect(await listFor('membre', hidden.id)).toMatchObject({ canRead: true });
      expect(await listFor('pres', hidden.id)).toBeTruthy();
      expect(await listFor('admin', hidden.id)).toBeTruthy();
      expect((await get(`/channels/${hidden.id}/messages`, 'autre')).status).toBe(404);
      expect((await send('post', `/channels/${hidden.id}/join`, 'autre', { message: 'Puis-je ?' })).status).toBe(404);
      expect((await send('post', `/channels/${hidden.id}/call`, 'autre')).status).toBe(404);
      // On ne peut pas non plus cacher ou ouvrir un salon en tant que simple membre
      expect((await send('patch', `/channels/${hidden.id}`, 'membre', { visibility: 'LISTED' })).status).toBe(403);
    });
  });

  describe('demandes d\'adhésion', () => {
    it('envoie la demande d\'un compte gratuit aux admins du groupe, qui l\'acceptent', async () => {
      await prisma.notification.deleteMany({ where: { userId: users.mentor.id } });
      const ask = await send('post', `/channels/${proposed.id}/join`, 'gratuit', { message: 'Je prépare le concours' });
      expect(ask.status).toBe(201);
      expect((await send('post', `/channels/${proposed.id}/join`, 'gratuit', {})).status).toBe(409);
      expect(await prisma.notification.count({ where: { userId: users.mentor.id, message: { contains: 'Fanta Gratuite' } } })).toBe(1);
      expect(await listFor('gratuit', proposed.id)).toMatchObject({ myStatus: 'PENDING', canRequest: false, canRead: false });
      expect((await listFor('mentor', proposed.id)).pendingCount).toBe(1);
      // Une demande n'ouvre rien tant qu'elle n'est pas acceptée
      expect((await get(`/channels/${proposed.id}/messages`, 'gratuit')).status).toBe(403);

      const members = (await get(`/channels/${proposed.id}/members`, 'mentor')).body.data.members;
      const pending = members.find((m) => m.userId === users.gratuit.id);
      expect(pending).toMatchObject({ status: 'PENDING', message: 'Je prépare le concours', free: true });
      // Un autre membre du groupe n'y touche pas
      expect((await send('post', `/channels/${proposed.id}/members/${pending.id}/decision`, 'autre', { decision: 'ACCEPTED' })).status).toBe(403);
      const accepted = await send('post', `/channels/${proposed.id}/members/${pending.id}/decision`, 'mentor', { decision: 'ACCEPTED' });
      expect(accepted.status).toBe(200);
      expect(await listFor('gratuit', proposed.id)).toMatchObject({ isMember: true, canRead: true, canPost: true, canRequest: false });
      expect((await send('post', `/channels/${proposed.id}/messages`, 'gratuit', { body: 'Merci de m\'avoir acceptée' })).status).toBe(201);
      // … mais le compte gratuit reste hors du reste du salon
      const general = (await get('/channels', 'membre')).body.data.channels.find((c) => c.slug === 'general');
      expect((await get(`/channels/${general.id}/messages`, 'gratuit')).status).toBe(404);
    });

    it('respecte le nombre de places et peut refuser', async () => {
      // 2 places : le mentor + la personne acceptée = complet, la demande n'est même pas prise
      const closed = await send('post', `/channels/${proposed.id}/join`, 'autre', {});
      expect(closed.status).toBe(400);
      expect(closed.body.message).toMatch(/complet/);
      await send('patch', `/channels/${proposed.id}`, 'mentor', { capacity: 3 });
      expect((await send('post', `/channels/${proposed.id}/join`, 'autre', {})).status).toBe(201);
      const pending = (await get(`/channels/${proposed.id}/members`, 'mentor')).body.data.members.find((m) => m.userId === users.autre.id);
      await send('patch', `/channels/${proposed.id}`, 'mentor', { capacity: 2 });
      const full = await send('post', `/channels/${proposed.id}/members/${pending.id}/decision`, 'mentor', { decision: 'ACCEPTED' });
      expect(full.status).toBe(400);
      expect(full.body.message).toMatch(/complet/);
      expect((await send('post', `/channels/${proposed.id}/members/${pending.id}/decision`, 'mentor', { decision: 'REFUSED' })).status).toBe(200);
      expect(await listFor('autre', proposed.id)).toMatchObject({ myStatus: 'REFUSED', canRead: false });
      // Redemander tout de suite : refusé, le temps de laisser passer quelques jours
      expect((await send('post', `/channels/${proposed.id}/join`, 'autre', {})).status).toBe(403);
      expect((await send('patch', `/channels/${proposed.id}`, 'mentor', { capacity: 1 })).status).toBe(400); // moins que les membres actuels
      expect((await send('patch', `/channels/${proposed.id}`, 'mentor', { capacity: 5 })).status).toBe(200);
    });

    it('bloque une personne : elle ne voit plus le groupe, ne peut plus le demander, jusqu\'au déblocage', async () => {
      const row = (await get(`/channels/${proposed.id}/members`, 'mentor')).body.data.members.find((m) => m.userId === users.gratuit.id);
      expect((await send('post', `/channels/${proposed.id}/members/${row.id}/decision`, 'mentor', { decision: 'BLOCKED' })).status).toBe(200);
      expect(await listFor('gratuit', proposed.id)).toBeUndefined();
      expect((await get(`/channels/${proposed.id}/messages`, 'gratuit')).status).toBe(404);
      expect((await send('post', `/channels/${proposed.id}/join`, 'gratuit', {})).status).toBe(404);
      expect((await get(`/channels/${proposed.id}/members`, 'mentor')).body.data.members.find((m) => m.id === row.id).status).toBe('BLOCKED');
      expect((await send('post', `/channels/${proposed.id}/members/${row.id}/decision`, 'mentor', { decision: 'UNBLOCKED' })).status).toBe(200);
      expect((await listFor('gratuit', proposed.id)).canRequest).toBe(true);
    });

    it('permet de quitter un groupe', async () => {
      await send('post', `/channels/${proposed.id}/join`, 'gratuit', {});
      const row = (await get(`/channels/${proposed.id}/members`, 'mentor')).body.data.members.find((m) => m.userId === users.gratuit.id);
      await send('post', `/channels/${proposed.id}/members/${row.id}/decision`, 'mentor', { decision: 'ACCEPTED' });
      expect((await send('post', `/channels/${proposed.id}/leave`, 'gratuit')).status).toBe(200);
      expect((await get(`/channels/${proposed.id}/messages`, 'gratuit')).status).toBe(403);
    });
  });

  describe('admins de groupe', () => {
    it('est nommé et révoqué par la Présidence ou un administrateur, jamais par un admin de groupe', async () => {
      expect((await send('put', `/channels/${hidden.id}/members/${users.adm1.id}/role`, 'membre', { role: 'ADMIN' })).status).toBe(403);
      expect((await send('put', `/channels/${proposed.id}/members/${users.adm1.id}/role`, 'mentor', { role: 'ADMIN' })).status).toBe(403);
      const named = await send('put', `/channels/${hidden.id}/members/${users.adm1.id}/role`, 'pres', { role: 'ADMIN' });
      expect(named.status).toBe(200);
      // La personne nommée entre dans le groupe et peut l'administrer, même si ce n'est pas un mentor
      expect(await listFor('adm1', hidden.id)).toMatchObject({ isMember: true, myRole: 'ADMIN', canManage: true, canRead: true });
      expect((await get(`/channels/${hidden.id}/members`, 'adm1')).status).toBe(200);
      const log = await prisma.auditLog.findFirst({ where: { action: 'salon.admin_granted', resourceId: hidden.id }, orderBy: { createdAt: 'desc' } });
      expect(log.metadata).toMatchObject({ targetId: users.adm1.id });
    });

    it('permet à un admin de groupe de gérer son groupe seulement, sans toucher aux autres admins', async () => {
      expect((await send('post', `/channels/${hidden.id}/members`, 'adm1', { userIds: [users.autre.id] })).status).toBe(201);
      expect((await send('patch', `/channels/${hidden.id}`, 'adm1', { description: 'Entre nous' })).status).toBe(200);
      expect((await send('patch', `/channels/${hidden.id}`, 'adm1', { isArchived: true })).status).toBe(403);
      expect((await send('patch', `/channels/${hidden.id}`, 'adm1', { visibility: 'OPEN' })).status).toBe(403);
      // Autre groupe : aucun droit
      expect((await send('patch', `/channels/${proposed.id}`, 'adm1', { description: 'Intrus' })).status).toBe(403);
      await send('put', `/channels/${hidden.id}/members/${users.autre.id}/role`, 'admin', { role: 'ADMIN' });
      const others = (await get(`/channels/${hidden.id}/members`, 'adm1')).body.data.members;
      const second = others.find((m) => m.userId === users.autre.id);
      expect((await send('post', `/channels/${hidden.id}/members/${second.id}/decision`, 'adm1', { decision: 'REMOVED' })).status).toBe(403);
      expect((await send('post', `/channels/${hidden.id}/members/${second.id}/decision`, 'adm1', { decision: 'BLOCKED' })).status).toBe(403);
      const target = others.find((m) => m.userId === users.membre.id);
      expect((await send('post', `/channels/${hidden.id}/members/${target.id}/decision`, 'adm1', { decision: 'REMOVED' })).status).toBe(200);
      expect((await get(`/channels/${hidden.id}/messages`, 'membre')).status).toBe(404);
    });

    it('retire les droits aussitôt qu\'il est révoqué (Présidence ou administrateur)', async () => {
      const revoke = await send('put', `/channels/${hidden.id}/members/${users.adm1.id}/role`, 'admin', { role: 'MEMBER' });
      expect(revoke.status).toBe(200);
      expect((await get(`/channels/${hidden.id}/members`, 'adm1')).status).toBe(403);
      expect((await send('post', `/channels/${hidden.id}/members`, 'adm1', { userIds: [users.membre.id] })).status).toBe(403);
      // Il reste membre : il lit toujours le groupe
      expect(await listFor('adm1', hidden.id)).toMatchObject({ isMember: true, myRole: 'MEMBER', canManage: false, canRead: true });
      // La Présidence peut révoquer aussi
      await send('put', `/channels/${hidden.id}/members/${users.autre.id}/role`, 'pres', { role: 'MEMBER' });
      expect((await listFor('autre', hidden.id)).canManage).toBe(false);
      expect((await send('put', `/channels/${hidden.id}/members/${users.adm1.id}/role`, 'pres', { role: 'MEMBER' })).body.data.changed).toBe(false);
    });

    it('marque les messages des admins du groupe', async () => {
      await send('put', `/channels/${hidden.id}/members/${users.adm1.id}/role`, 'pres', { role: 'ADMIN' });
      await calm();
      await send('post', `/channels/${hidden.id}/messages`, 'adm1', { body: 'Bienvenue dans le cercle' });
      const list = (await get(`/channels/${hidden.id}/messages`, 'autre')).body.data.messages;
      expect(list.find((m) => m.body === 'Bienvenue dans le cercle').author.isGroupAdmin).toBe(true);
      // Un admin de groupe modère les messages de son groupe
      await calm();
      const spam = (await send('post', `/channels/${hidden.id}/messages`, 'autre', { body: 'Hors sujet' })).body.data;
      expect((await send('delete', `/messages/${spam.id}`, 'adm1')).status).toBe(200);
    });

    it('remet les salons dans l\'ordre voulu, par la Présidence seulement', async () => {
      const ids = (await get('/channels', 'pres')).body.data.channels.map((c) => c.id);
      const reversed = [...ids].reverse();
      expect((await send('post', '/channels/order', 'adm1', { ids: reversed })).status).toBe(403);
      expect((await send('post', '/channels/order', 'pres', { ids: reversed })).status).toBe(200);
      expect((await get('/channels', 'pres')).body.data.channels.map((c) => c.id)).toEqual(reversed);
    });
  });

  describe('chat en direct', () => {
    it('répond tout de suite à une requête « en direct » quand un message arrive, et rend la main sinon', async () => {
      const channel = proposed.id;
      const cursor = (await get(`/channels/${channel}/messages`, 'mentor')).body.data.serverTime;
      const quiet = Date.now();
      const empty = await get(`/channels/${channel}/messages?after=${encodeURIComponent(cursor)}&wait=1`, 'mentor');
      expect(empty.body.data.messages).toEqual([]);
      expect(Date.now() - quiet).toBeGreaterThanOrEqual(800);

      await calm();
      const waiting = get(`/channels/${channel}/messages?after=${encodeURIComponent(cursor)}&wait=6`, 'mentor').then((r) => r);
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      const t0 = Date.now();
      await send('post', `/channels/${channel}/messages`, 'mentor', { body: 'En direct !' });
      const live = await waiting;
      expect(live.body.data.messages.map((m) => m.body)).toContain('En direct !');
      expect(Date.now() - t0).toBeLessThan(3500);
    });

    it('ferme le chat en direct à qui n\'a pas le droit de lire', async () => {
      expect((await get(`/channels/${proposed.id}/messages?after=${encodeURIComponent(new Date().toISOString())}&wait=1`, 'autre')).status).toBe(403);
      expect((await get(`/channels/${hidden.id}/messages?wait=1`, 'gratuit')).status).toBe(404);
    });
  });

  describe('appels', () => {
    let call;
    it('lance un appel dans un groupe : les membres le voient et peuvent le rejoindre, pas les autres', async () => {
      expect((await send('post', `/channels/${hidden.id}/call`, 'gratuit')).status).toBe(404);
      const res = await send('post', `/channels/${hidden.id}/call`, 'adm1');
      expect(res.status).toBe(201);
      call = res.body.data;
      expect(call).toMatchObject({ existing: false, url: `/visio.html?reunion=${call.id}` });
      const again = await send('post', `/channels/${hidden.id}/call`, 'autre');
      expect(again.body.data).toMatchObject({ id: call.id, existing: true });
      expect((await listFor('autre', hidden.id)).call).toMatchObject({ id: call.id });
      expect((await get(`/channels/${hidden.id}/messages`, 'autre')).body.data.call).toMatchObject({ id: call.id });
      const visio = (path, who) => request(app).get(`/api/meetings/${call.id}/visio${path}`).set(as(who));
      expect((await visio('', 'autre')).status).toBe(200);
      expect((await visio('', 'gratuit')).status).toBe(404);
      expect((await visio('', 'mentor')).status).toBe(404);
      expect((await visio('', 'adm1')).body.data).toMatchObject({ isModerator: true, visioStatus: 'LIVE' });
    });

    it('prévient les membres, et le termine pour tous', async () => {
      expect(await prisma.notification.count({ where: { userId: users.autre.id, title: { contains: 'lance un appel' } } })).toBeGreaterThanOrEqual(1);
      expect((await send('delete', `/channels/${hidden.id}/call`, 'autre')).status).toBe(403);
      expect((await send('delete', `/channels/${hidden.id}/call`, 'adm1')).body.data).toEqual({ ended: true });
      expect((await listFor('autre', hidden.id)).call).toBeNull();
      // Un appel terminé n'encombre pas la liste des rencontres
      const meetings = await request(app).get('/api/meetings').set(as('autre'));
      expect(meetings.body.data.map((m) => m.id)).not.toContain(call.id);
    });

    it('réserve la planification d\'une rencontre de groupe à ses admins', async () => {
      const body = { startsAt: new Date(Date.now() + 86400000).toISOString(), durationMinutes: 45, topic: 'Méthode' };
      expect((await send('post', `/channels/${hidden.id}/meetings`, 'autre', body)).status).toBe(403);
      const res = await send('post', `/channels/${hidden.id}/meetings`, 'adm1', body);
      expect(res.status).toBe(201);
      const meetings = await request(app).get('/api/meetings').set(as('autre'));
      expect(meetings.body.data.map((m) => m.id)).toContain(res.body.data.id);
    });
  });

  describe('annonces synchronisées avec les Actualités', () => {
    let annonces;
    beforeAll(async () => { annonces = (await get('/channels', 'pres')).body.data.channels.find((c) => c.slug === 'annonces'); });

    it('publie une annonce du salon dans les Actualités, et la tient à jour', async () => {
      await calm();
      expect((await send('post', `/channels/${annonces.id}/messages`, 'admin', { body: 'Rien\nà publier', publishToNews: true })).status).toBe(201);
      const refused = await send('post', `/channels/${annonces.id}/messages`, 'mentor', { body: 'Intrus', publishToNews: true });
      expect(refused.status).toBe(403);
      await calm();
      const res = await send('post', `/channels/${annonces.id}/messages`, 'pres', { body: 'Réunion générale samedi\nRendez-vous à 21 h sur la visio du club.', publishToNews: true });
      expect(res.status).toBe(201);
      expect(res.body.data.synced).toBe(true);
      const message = await prisma.chatMessage.findUnique({ where: { id: res.body.data.id } });
      const post = await prisma.post.findUnique({ where: { id: message.postId } });
      expect(post).toMatchObject({ title: 'Réunion générale samedi', category: 'ANNONCE', status: 'PUBLISHED', content: 'Rendez-vous à 21 h sur la visio du club.' });
      const pub = await request(app).get('/api/blog/slug/' + post.slug);
      expect(pub.status).toBe(200);

      await send('patch', `/messages/${res.body.data.id}`, 'pres', { body: 'Réunion générale samedi\nRendez-vous à 20 h.' });
      expect((await prisma.post.findUnique({ where: { id: post.id } })).content).toBe('Rendez-vous à 20 h.');
      await send('delete', `/messages/${res.body.data.id}`, 'pres');
      expect((await prisma.post.findUnique({ where: { id: post.id } })).status).toBe('ARCHIVED');
    });

    it('reprend dans le salon un article « Annonce » publié, le met à jour et le retire quand l\'article est dépublié', async () => {
      const BlogService = require('../src/services/blogService');
      const post = await BlogService.createPost({ title: `${TAG} Inscriptions ouvertes`, content: 'Les inscriptions au concours sont ouvertes jusqu\'au 30.', category: 'ANNONCE', excerpt: 'Inscriptions ouvertes' }, users.admin.id);
      const inChannel = async () => prisma.chatMessage.findFirst({ where: { postId: post.id } });
      expect(await inChannel()).toBeNull(); // un brouillon n'est pas annoncé
      await BlogService.publishPost(post.id);
      const mirrored = await inChannel();
      expect(mirrored).toMatchObject({ channelId: annonces.id, deletedAt: null });
      expect(mirrored.body).toContain(`${TAG} Inscriptions ouvertes`);
      expect(mirrored.body).toContain(`/blog-post.html?slug=${encodeURIComponent(post.slug)}`);
      // Visible des comptes gratuits
      const seen = (await get(`/channels/${annonces.id}/messages`, 'gratuit')).body.data.messages;
      expect(seen.some((m) => m.body.includes('Inscriptions ouvertes'))).toBe(true);
      await BlogService.updatePost(post.id, { excerpt: 'Dernier jour le 30' });
      expect((await inChannel()).body).toContain('Dernier jour le 30');
      await BlogService.unpublishPost(post.id);
      expect((await inChannel()).deletedAt).toBeTruthy();
      await BlogService.publishPost(post.id);
      expect((await inChannel()).deletedAt).toBeNull();
      // Un article d'une autre catégorie n'apparaît pas dans le salon
      const other = await BlogService.createPost({ title: `${TAG} Visite d'entreprise`, content: 'Compte rendu de la visite.', category: 'VISITE' }, users.admin.id);
      await BlogService.publishPost(other.id);
      expect(await prisma.chatMessage.findFirst({ where: { postId: other.id } })).toBeNull();
    });
  });
});
