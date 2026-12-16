/**
 * Salon des membres et groupes (fusionnés) : discussion, groupes sur demande, annonces, appels.
 * Les règles d'accès (qui voit, lit, écrit, administre) vivent dans salonAccess.js et sont revérifiées à chaque requête :
 * un groupe caché dont on n'est pas membre est introuvable (404), un compte gratuit ne voit que les annonces ouvertes
 * et la liste des groupes proposés, une personne retirée ou bloquée perd l'accès aussitôt.
 */
const prisma = require('../config/database');
const AuditService = require('./auditService');
const notificationService = require('./notificationService');
const r2Storage = require('./r2StorageService');
const logger = require('../utils/logger');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');
const { isPresident, isOverseer, isAdherent, isMentor, staffIds, accessOf, ADHERENT_WHERE } = require('./salonAccess');

const MAX_BODY = 2000;
const PAGE = 60;
const FLOOD_WINDOW_MS = 10000;
const FLOOD_MAX = 6;
const MAX_ATTACHMENTS = 4;
const MAX_MENTIONS = 10;
const MAX_WAIT_S = 8; // attente maximale d'une requête « en direct » (limite des fonctions serveur)
const CALL_MAX_AGE_MS = 4 * 3600000; // un appel plus ancien est considéré comme terminé (durée du jeton de visio)
const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];

const DEFAULT_CHANNELS = [
  { slug: 'general', name: 'Général', icon: '💬', description: 'Le salon de tout le club : échanges libres et entraide du quotidien.', position: 1 },
  { slug: 'annonces', name: 'Annonces', icon: '📣', description: 'Informations officielles du bureau : réunions, décisions, rendez-vous.', staffOnlyPost: true, publicRead: true, position: 2 },
  { slug: 'projets', name: 'Projets', icon: '🌱', description: 'Agrinova et les autres projets du club : avancement, idées, coups de main.', position: 3 },
  { slug: 'orientation', name: 'Orientation et concours', icon: '🎓', description: 'Concours, bourses, filières : partagez ce que vous avez appris, demandez conseil.', position: 4 },
];

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const cleanBody = (value) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
const authorName = (u) => `${u.firstName} ${u.lastName}`.trim();

/**
 * Charge un groupe en vérifiant ce que la personne a le droit d'y faire.
 * need : 'visible' (le voir), 'read' (lire les messages), 'post' (écrire), 'manage' (l'administrer).
 * Un groupe qu'on ne doit pas voir est « introuvable », jamais « interdit » : son existence reste secrète.
 */
async function loadChannel(id, user, need = 'visible') {
  const channel = await prisma.chatChannel.findUnique({ where: { id } });
  if (!channel) throw new NotFoundError('Salon introuvable');
  const [member, staff] = await Promise.all([
    prisma.chatMember.findUnique({ where: { channelId_userId: { channelId: id, userId: user.id } } }),
    staffIds([user.id]).then((s) => s.has(user.id)),
  ]);
  const access = accessOf(user, channel, member, staff);
  if (!access.visible || (channel.isArchived && !isOverseer(user))) throw new NotFoundError('Salon introuvable');
  if (need === 'read' && !access.canRead) {
    throw new ForbiddenError(channel.visibility === 'LISTED' ? 'Rejoignez ce groupe pour lire ses messages' : 'Ce salon est réservé aux adhérents du club');
  }
  if (need === 'post' && !access.canPost) {
    if (channel.isArchived) throw new BadRequestError('Ce salon est archivé');
    if (channel.staffOnlyPost) throw new ForbiddenError('Seul le bureau écrit dans ce salon');
    throw new ForbiddenError(access.canRead && !isAdherent(user) && channel.visibility === 'OPEN'
      ? 'Votre compte gratuit lit ce salon mais n\'y écrit pas : devenez adhérent du club pour participer'
      : 'Vous ne pouvez pas écrire dans ce salon');
  }
  if (need === 'manage' && !access.canManage) throw new ForbiddenError('Seuls les admins du groupe et la Présidence peuvent faire cela');
  return { channel, member, access, viewerStaff: staff };
}

/** Personnes qui lisent un salon (mentions, alertes) */
async function peopleOf(channel) {
  const select = { id: true, firstName: true, lastName: true };
  if (channel.visibility === 'OPEN') {
    return prisma.user.findMany({ where: ADHERENT_WHERE, select, orderBy: { firstName: 'asc' }, take: 500 });
  }
  const [members, presidents] = await Promise.all([
    prisma.chatMember.findMany({ where: { channelId: channel.id, status: 'ACTIVE', user: { isActive: true } }, select: { user: { select } } }),
    prisma.user.findMany({ where: { role: 'ULTRA_ADMIN', isActive: true }, select }),
  ]);
  const map = new Map();
  [...members.map((m) => m.user), ...presidents].forEach((u) => map.set(u.id, u));
  return [...map.values()];
}

function messageDto(m, { me, staff, canModerate, names, admins }) {
  const deleted = Boolean(m.deletedAt);
  return {
    id: m.id,
    channelId: m.channelId,
    body: deleted ? '' : m.body,
    attachments: deleted ? [] : (Array.isArray(m.attachments) ? m.attachments : []),
    mentions: deleted ? [] : (names?.filter((n) => (m.mentions || []).includes(n.id)) || []),
    deleted,
    createdAt: m.createdAt,
    editedAt: m.editedAt,
    synced: Boolean(m.postId),
    author: {
      id: m.author.id, name: authorName(m.author), avatarUrl: m.author.avatarUrl || null,
      isStaff: staff.has(m.author.id), isGroupAdmin: Boolean(admins?.has(m.author.id)),
    },
    replyTo: m.replyTo ? {
      id: m.replyTo.id,
      authorName: authorName(m.replyTo.author),
      excerpt: m.replyTo.deletedAt ? 'Message supprimé' : m.replyTo.body.slice(0, 120),
    } : null,
    mine: m.authorId === me,
    canEdit: !deleted && m.authorId === me,
    canDelete: !deleted && (m.authorId === me || canModerate),
  };
}

const MESSAGE_INCLUDE = {
  author: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
  replyTo: { select: { id: true, body: true, deletedAt: true, author: { select: { firstName: true, lastName: true } } } },
};

/** Mentions valides : des personnes qui ont accès au salon, jamais soi-même */
async function validMentions(channel, user, ids) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((v) => typeof v === 'string'))].slice(0, MAX_MENTIONS);
  if (!wanted.length) return [];
  const people = await peopleOf(channel);
  const allowed = new Set(people.map((p) => p.id));
  return wanted.filter((id) => allowed.has(id) && id !== user.id);
}

function validAttachments(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > MAX_ATTACHMENTS) throw new BadRequestError(`${MAX_ATTACHMENTS} fichiers maximum par message`);
  const base = String(r2Storage.publicDomain || '').replace(/\/+$/, '');
  return list.map((a) => {
    const url = String(a?.url || '');
    // Seuls les fichiers téléversés sur le stockage du club sont acceptés (pas de lien externe déguisé)
    if (!base || !url.startsWith(`${base}/`)) throw new BadRequestError('Fichier joint non valide');
    if (!FILE_TYPES.includes(a.mimeType)) throw new BadRequestError('Type de fichier non autorisé');
    return { url, name: String(a.name || 'fichier').slice(0, 200), mimeType: a.mimeType, size: Number.isFinite(a.size) ? a.size : 0 };
  });
}

async function mentionNames(rows) {
  const ids = [...new Set(rows.flatMap((m) => m.mentions || []))];
  if (!ids.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } });
  return users.map((u) => ({ id: u.id, name: authorName(u) }));
}

/** Appels en cours (réunions en direct liées à des groupes) : { channelId -> appel } */
async function activeCalls(channelIds) {
  if (!channelIds.length) return new Map();
  const rows = await prisma.meeting.findMany({
    where: { channelId: { in: channelIds }, visioStatus: 'LIVE', cancelledAt: null, createdAt: { gt: new Date(Date.now() - CALL_MAX_AGE_MS) } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, title: true, channelId: true, createdAt: true, createdBy: { select: { firstName: true, lastName: true } } },
  });
  const map = new Map();
  rows.forEach((r) => { if (!map.has(r.channelId)) map.set(r.channelId, { id: r.id, startedAt: r.createdAt, by: authorName(r.createdBy), url: `/visio.html?reunion=${r.id}` }); });
  return map;
}

class SalonService {
  static async ensureDefaults() {
    if (await prisma.chatChannel.count()) return;
    await prisma.chatChannel.createMany({ data: DEFAULT_CHANNELS, skipDuplicates: true });
  }

  /**
   * Liste du Salon pour cette personne : seulement ce qu'elle a le droit de voir.
   * Compte gratuit : les annonces ouvertes + les groupes proposés (où demander à entrer) ; adhérent : en plus tous les salons ouverts.
   */
  static async listChannels(user) {
    await SalonService.ensureDefaults();
    const [channels, members, reads, staffSet] = await Promise.all([
      prisma.chatChannel.findMany({
        where: { isArchived: false },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        include: { _count: { select: { members: { where: { status: 'ACTIVE' } } } } },
      }),
      prisma.chatMember.findMany({ where: { userId: user.id } }),
      prisma.chatRead.findMany({ where: { userId: user.id } }),
      staffIds([user.id]),
    ]);
    const viewerStaff = staffSet.has(user.id);
    const byChannel = new Map(members.map((m) => [m.channelId, m]));
    const lastRead = new Map(reads.map((r) => [r.channelId, r.lastReadAt]));
    const mutedSet = new Set(reads.filter((r) => r.muted).map((r) => r.channelId));
    const seen = channels.map((c) => ({ c, access: accessOf(user, c, byChannel.get(c.id) || null, viewerStaff) })).filter((x) => x.access.visible);

    const manageIds = seen.filter((x) => x.access.canManage).map((x) => x.c.id);
    const readableIds = seen.filter((x) => x.access.canRead).map((x) => x.c.id);
    const [pending, calls] = await Promise.all([
      manageIds.length ? prisma.chatMember.groupBy({ by: ['channelId'], where: { channelId: { in: manageIds }, status: 'PENDING' }, _count: { _all: true } }) : [],
      activeCalls(readableIds),
    ]);
    const pendingBy = new Map(pending.map((p) => [p.channelId, p._count._all]));

    const rows = await Promise.all(seen.map(async ({ c, access }) => {
      let unread = 0; let lastMessageAt = null;
      if (access.canRead) {
        // Un salon jamais ouvert n'affiche pas tout son historique comme « non lu »
        const since = lastRead.get(c.id);
        const [count, last] = await Promise.all([
          since ? prisma.chatMessage.count({ where: { channelId: c.id, deletedAt: null, createdAt: { gt: since }, authorId: { not: user.id } } }) : 0,
          prisma.chatMessage.findFirst({ where: { channelId: c.id, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
        ]);
        unread = count; lastMessageAt = last?.createdAt || null;
      }
      const member = byChannel.get(c.id);
      return {
        id: c.id, slug: c.slug, name: c.name, icon: c.icon, description: c.description,
        visibility: c.visibility, isPrivate: c.visibility !== 'OPEN', staffOnlyPost: c.staffOnlyPost, publicRead: c.publicRead,
        domain: c.domain, capacity: c.capacity,
        memberCount: c.visibility === 'OPEN' ? null : c._count.members,
        isMember: access.active, myRole: access.active ? member.role : null, myStatus: member?.status || null,
        canRead: access.canRead, canPost: access.canPost, canManage: access.canManage,
        pendingCount: access.canManage ? (pendingBy.get(c.id) || 0) : 0,
        // Une demande refusée ou un départ n'empêche pas de redemander ; un blocage, si (le groupe n'apparaît même plus)
        canRequest: !access.canRead && c.visibility === 'LISTED' && member?.status !== 'PENDING',
        muted: mutedSet.has(c.id), unread, lastMessageAt, call: calls.get(c.id) || null,
        position: c.position,
      };
    }));
    return {
      channels: rows,
      isStaff: viewerStaff,
      isPresident: isPresident(user),
      isOverseer: isOverseer(user),
      isAdherent: isAdherent(user),
      canCreate: isOverseer(user) || (isMentor(user) && isAdherent(user)),
    };
  }

  /** Personnes qu'on peut mentionner dans ce salon */
  static async people(user, channelId) {
    const { channel } = await loadChannel(channelId, user, 'read');
    const people = await peopleOf(channel);
    return people.filter((p) => p.id !== user.id).map((p) => ({ id: p.id, name: authorName(p) })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  /**
   * Derniers messages d'un salon, ou ceux arrivés après `after`. Avec `wait` (secondes), la requête patiente jusqu'à
   * l'arrivée d'un message : le chat se met à jour en direct, sans connexion permanente (compatible avec l'hébergement).
   */
  static async listMessages(user, channelId, { after, before, wait } = {}) {
    const { channel, access } = await loadChannel(channelId, user, 'read');
    const waitMs = Math.min(Math.max(Number(wait) || 0, 0), MAX_WAIT_S) * 1000;
    const deadline = Date.now() + waitMs;
    let rows; let serverTime;
    const changed = (since) => ({ channelId, OR: [{ createdAt: { gt: since } }, { editedAt: { gt: since } }, { deletedAt: { gt: since } }] });
    if (after) {
      const since = new Date(after);
      if (Number.isNaN(since.getTime())) throw new BadRequestError('Date invalide');
      // Nouveaux messages, mais aussi ceux modifiés ou supprimés depuis : le client les remplace
      for (;;) {
        // Curseur pris AVANT la lecture, avec un léger recouvrement : aucun message ne passe entre deux actualisations
        serverTime = new Date(Date.now() - 2000).toISOString();
        if (waitMs && Date.now() < deadline && !(await prisma.chatMessage.findFirst({ where: changed(since), select: { id: true } }))) {
          await sleep(900);
          continue;
        }
        rows = await prisma.chatMessage.findMany({ where: changed(since), orderBy: { createdAt: 'asc' }, take: 200, include: MESSAGE_INCLUDE });
        break;
      }
    } else {
      serverTime = new Date(Date.now() - 2000).toISOString();
      const where = { channelId, ...(before ? { createdAt: { lt: new Date(before) } } : {}) };
      rows = (await prisma.chatMessage.findMany({ where, orderBy: { createdAt: 'desc' }, take: PAGE, include: MESSAGE_INCLUDE })).reverse();
    }
    const [staff, names, adminRows, calls] = await Promise.all([
      staffIds(rows.map((m) => m.authorId)),
      mentionNames(rows),
      channel.visibility === 'OPEN' ? [] : prisma.chatMember.findMany({ where: { channelId, role: 'ADMIN', status: 'ACTIVE' }, select: { userId: true } }),
      activeCalls([channelId]),
    ]);
    const admins = new Set(adminRows.map((a) => a.userId));
    const canModerate = access.canManage;
    return {
      messages: rows.map((m) => messageDto(m, { me: user.id, staff, canModerate, names, admins })),
      hasMore: !after && rows.length === PAGE,
      serverTime,
      call: calls.get(channelId) || null,
    };
  }

  static async post(user, channelId, { body, replyToId, mentionIds, attachments, publishToNews, title }) {
    const { channel, access } = await loadChannel(channelId, user, 'post');
    const text = cleanBody(body);
    const files = validAttachments(attachments);
    if (!text && !files.length) throw new BadRequestError('Écrivez un message');
    if (text.length > MAX_BODY) throw new BadRequestError(`Message trop long (${MAX_BODY} caractères maximum)`);

    const recent = await prisma.chatMessage.count({ where: { authorId: user.id, createdAt: { gt: new Date(Date.now() - FLOOD_WINDOW_MS) } } });
    if (recent >= FLOOD_MAX) throw Object.assign(new BadRequestError('Doucement : attendez quelques secondes avant d\'écrire à nouveau'), { statusCode: 429 });

    let replyTo = null;
    if (replyToId) {
      replyTo = await prisma.chatMessage.findUnique({ where: { id: replyToId }, select: { id: true, channelId: true, authorId: true } });
      if (!replyTo || replyTo.channelId !== channelId) throw new BadRequestError('Le message auquel vous répondez est introuvable');
    }
    const mentions = await validMentions(channel, user, mentionIds);
    let created = await prisma.chatMessage.create({
      data: { channelId, authorId: user.id, body: text, replyToId: replyTo?.id || null, mentions, attachments: files.length ? files : undefined },
      include: MESSAGE_INCLUDE,
    });
    // Annonce du bureau : publiée aussi dans les Actualités (même texte, un seul contenu synchronisé)
    if (publishToNews) {
      if (channel.slug !== 'annonces' || !isOverseer(user)) throw new ForbiddenError('Seuls la Présidence et les administrateurs publient une annonce dans les Actualités');
      created = await require('./announcementSyncService').publishMessage(created, { title, user }) || created;
    }
    await SalonService.markRead(user, channelId);
    await SalonService.notify({ user, channel, message: created, replyAuthorId: replyTo?.authorId, mentions });
    return messageDto(created, { me: user.id, staff: await staffIds([user.id]), canModerate: access.canManage, names: await mentionNames([created]), admins: new Set() });
  }

  /** Alerte (cloche + notification poussée si activée) : réponse à son message, mention. Jamais bloquant. */
  static async notify({ user, channel, message, replyAuthorId, mentions }) {
    try {
      const who = `${user.firstName || ''} ${user.lastName || ''}`.trim();
      const author = who || (await prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } }).then(authorName));
      const excerpt = (message.body || 'a envoyé un fichier').slice(0, 100);
      const url = `salon.html?salon=${encodeURIComponent(channel.slug)}`;
      const targets = new Map();
      if (replyAuthorId && replyAuthorId !== user.id) targets.set(replyAuthorId, `${author} a répondu à votre message`);
      mentions.forEach((id) => targets.set(id, `${author} vous a mentionné`));
      const jobs = [...targets.entries()].map(([userId, title]) => notificationService.createNotification({
        userId, type: 'SYSTEM', title: `💬 ${title}`, message: `${channel.visibility === 'OPEN' ? 'Salon' : 'Groupe'} « ${channel.name} » : ${excerpt}`, url,
        dedupeKey: `salon:${message.id}:${userId}`,
      }));
      await Promise.allSettled(jobs);

      // Tous les autres membres du salon : une seule alerte par salon dans la cloche (remise à jour à chaque
      // message), et une notification poussée par message. Les salons en sourdine sont ignorés.
      const [people, muted] = await Promise.all([
        peopleOf(channel),
        prisma.chatRead.findMany({ where: { channelId: channel.id, muted: true }, select: { userId: true } }),
      ]);
      const mutedIds = new Set(muted.map((m) => m.userId));
      const recipients = people.map((p) => p.id).filter((id) => id !== user.id && !targets.has(id) && !mutedIds.has(id));
      const text = `${author} : ${excerpt}`;
      const title = `💬 ${channel.visibility === 'OPEN' ? 'Salon' : 'Groupe'} « ${channel.name} »`;
      for (let i = 0; i < recipients.length; i += 25) {
        await Promise.allSettled(recipients.slice(i, i + 25).map(async (userId) => {
          const key = `salon-chan:${channel.id}:${userId}`;
          const data = { title, message: text, url, isRead: false, readAt: null, createdAt: new Date() };
          const notification = await prisma.notification.upsert({
            where: { dedupeKey: key }, update: data, create: { userId, type: 'SYSTEM', dedupeKey: key, ...data },
          });
          await notificationService.sendPushNotification({ userId, notification }).catch(() => {});
        }));
      }
    } catch (error) {
      logger.warn(`[Salon] notification non envoyée : ${error.message}`);
    }
  }

  static async upload(user, file) {
    if (!isAdherent(user) && !(await prisma.chatMember.count({ where: { userId: user.id, status: 'ACTIVE' } }))) {
      throw new ForbiddenError('Envoi de fichiers réservé aux adhérents et aux membres d\'un groupe');
    }
    if (!file) throw new BadRequestError('Aucun fichier sélectionné');
    if (!FILE_TYPES.includes(file.mimetype)) throw new BadRequestError('Formats acceptés : JPEG, PNG, WebP, GIF et PDF');
    const result = await r2Storage.uploadFile({ buffer: file.buffer, originalName: file.originalname, mimeType: file.mimetype, folder: 'salon' });
    return { url: result.url, name: String(file.originalname || 'fichier').slice(0, 200), mimeType: file.mimetype, size: result.size || file.size };
  }

  static async edit(user, messageId, body) {
    const message = await prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message || message.deletedAt) throw new NotFoundError('Message introuvable');
    const { access } = await loadChannel(message.channelId, user, 'post');
    if (message.authorId !== user.id) throw new ForbiddenError('Vous ne pouvez modifier que vos messages');
    const text = cleanBody(body);
    const hasFiles = Array.isArray(message.attachments) && message.attachments.length > 0;
    if (!text && !hasFiles) throw new BadRequestError('Le message est vide');
    if (text.length > MAX_BODY) throw new BadRequestError(`Message trop long (${MAX_BODY} caractères maximum)`);
    const updated = await prisma.chatMessage.update({ where: { id: messageId }, data: { body: text, editedAt: new Date() }, include: MESSAGE_INCLUDE });
    if (updated.postId) await require('./announcementSyncService').messageChanged(updated).catch((e) => logger.warn(`[Salon] synchronisation Actualités : ${e.message}`));
    return messageDto(updated, { me: user.id, staff: await staffIds([user.id]), canModerate: access.canManage, names: await mentionNames([updated]), admins: new Set() });
  }

  static async remove(user, messageId, meta = {}) {
    const message = await prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message || message.deletedAt) throw new NotFoundError('Message introuvable');
    const { access, viewerStaff } = await loadChannel(message.channelId, user, 'read');
    const own = message.authorId === user.id;
    if (!own && !access.canManage && !viewerStaff) throw new ForbiddenError('Vous ne pouvez supprimer que vos messages');
    // Le texte est effacé : un message retiré n'est plus lisible, même par le bureau
    await prisma.chatMessage.update({ where: { id: messageId }, data: { deletedAt: new Date(), body: '', mentions: [], attachments: null } });
    if (message.postId) await require('./announcementSyncService').messageRemoved(message).catch((e) => logger.warn(`[Salon] synchronisation Actualités : ${e.message}`));
    if (!own) {
      await AuditService.log({
        userId: user.id, action: 'salon.message_removed', module: 'salon', resource: 'ChatMessage', resourceId: messageId,
        metadata: { authorId: message.authorId, channelId: message.channelId }, ...meta,
      });
    }
    return { id: messageId };
  }

  static async markRead(user, channelId) {
    await loadChannel(channelId, user, 'read');
    await prisma.chatRead.upsert({
      where: { userId_channelId: { userId: user.id, channelId } },
      update: { lastReadAt: new Date() },
      create: { userId: user.id, channelId },
    });
    await prisma.notification.updateMany({
      where: { userId: user.id, dedupeKey: `salon-chan:${channelId}:${user.id}`, isRead: false },
      data: { isRead: true, readAt: new Date() },
    }).catch(() => {});
    return { ok: true };
  }

  static async setMuted(user, channelId, muted) {
    await loadChannel(channelId, user, 'read');
    await prisma.chatRead.upsert({
      where: { userId_channelId: { userId: user.id, channelId } },
      update: { muted: Boolean(muted) },
      create: { userId: user.id, channelId, muted: Boolean(muted) },
    });
    return { muted: Boolean(muted) };
  }

  /** Total de messages non lus (pastille du menu) */
  static async unreadTotal(user) {
    const { channels } = await SalonService.listChannels(user);
    return { unread: channels.reduce((n, c) => n + c.unread, 0), requests: channels.reduce((n, c) => n + c.pendingCount, 0) };
  }

  // ===== Appels (visio du groupe) =====

  /** Lance un appel dans le groupe, ou rejoint celui qui est déjà en cours */
  static async startCall(user, channelId) {
    const { channel, access } = await loadChannel(channelId, user, 'post');
    const existing = (await activeCalls([channelId])).get(channelId);
    if (existing) return { ...existing, existing: true };
    const call = await require('./meetingService').startChannelCall(user, channel, { moderator: access.canManage });
    return { ...call, existing: false };
  }

  static async endCall(user, channelId) {
    const { access } = await loadChannel(channelId, user, 'read');
    const call = (await activeCalls([channelId])).get(channelId);
    if (!call) return { ended: false };
    const meeting = await prisma.meeting.findUnique({ where: { id: call.id }, select: { createdById: true } });
    if (meeting.createdById !== user.id && !access.canManage) throw new ForbiddenError('Seuls celui qui a lancé l\'appel et les admins du groupe le terminent');
    await prisma.meeting.update({ where: { id: call.id }, data: { visioStatus: 'CLOSED' } });
    return { ended: true };
  }
}

SalonService.DEFAULT_CHANNELS = DEFAULT_CHANNELS;
SalonService.loadChannel = loadChannel;
SalonService.MESSAGE_INCLUDE = MESSAGE_INCLUDE;
SalonService.peopleOf = peopleOf;
SalonService.activeCalls = activeCalls;
module.exports = SalonService;
