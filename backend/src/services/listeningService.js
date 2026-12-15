const prisma = require('../config/database');
const NotificationService = require('./notificationService');
const AuditService = require('./auditService');
const logger = require('../utils/logger');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');

/**
 * Canal d'écoute : un membre (ou un compte gratuit) écrit à la Présidence du club et reçoit une réponse.
 * - Le fil est privé : seuls son auteur et la Présidence le lisent.
 * - Un message déclenche une notification à la Présidence ; une réponse, une notification à l'auteur.
 * - Garde-fous : 3 fils ouverts au plus par personne, 5 nouveaux fils par jour, 10 messages par jour et par fil.
 */
const TOPICS = {
  ORIENTATION: 'Orientation et choix de filière',
  CONCOURS: 'Concours, bourses, dossiers',
  MENTORAT: 'Mentorat',
  FORMATION: 'Formations',
  PERSONNEL: 'Je me sens perdu(e) ou j\'ai besoin de parler',
  COMPTE: 'Mon compte ou un problème sur le site',
  IDEE: 'Une idée ou une suggestion',
  AUTRE: 'Autre sujet',
};
const STATUSES = ['OPEN', 'ANSWERED', 'CLOSED'];
const MAX_OPEN_THREADS = 3;
const MAX_NEW_THREADS_PER_DAY = 5;
const MAX_MESSAGES_PER_THREAD_PER_DAY = 10;
const MIN_LENGTH = 10;
const MAX_LENGTH = 2000;

const isPresident = (user) => user?.role === 'ULTRA_ADMIN';
const fullName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Un membre' : 'Un membre');
const day = () => new Date(Date.now() - 24 * 3600000);

async function presidentIds() {
  const users = await prisma.user.findMany({ where: { role: 'ULTRA_ADMIN', isActive: true }, select: { id: true } });
  return users.map((u) => u.id);
}

async function notify(userIds, payload) {
  for (const userId of new Set(userIds.filter(Boolean))) {
    try {
      await NotificationService.createNotification({ userId, type: 'SYSTEM', dedupeKey: null, ...payload });
    } catch (error) {
      logger.warn(`[Écoute] notification non envoyée : ${error.message}`);
    }
  }
}

function cleanBody(value) {
  const text = String(value || '').trim();
  if (text.length < MIN_LENGTH) throw new BadRequestError(`Écrivez au moins ${MIN_LENGTH} caractères pour que nous puissions vous répondre.`);
  if (text.length > MAX_LENGTH) throw new BadRequestError(`Votre message est trop long (${MAX_LENGTH} caractères maximum).`);
  return text;
}

const messageDto = (m, viewer) => ({
  id: m.id,
  body: m.body,
  fromStaff: m.fromStaff,
  mine: m.authorId === viewer.id,
  createdAt: m.createdAt,
  read: Boolean(m.readAt),
});

function summary(thread, extra = {}) {
  const last = thread.messages?.[0];
  return {
    id: thread.id,
    topic: thread.topic,
    topicLabel: TOPICS[thread.topic] || thread.topic,
    status: thread.status,
    createdAt: thread.createdAt,
    lastMessageAt: thread.lastMessageAt,
    preview: last ? last.body.slice(0, 140) : '',
    ...extra,
  };
}

class ListeningService {
  static get TOPICS() { return TOPICS; }

  static async createThread(user, { topic, message }) {
    if (!TOPICS[topic]) throw new BadRequestError('Choisissez un sujet dans la liste.');
    const body = cleanBody(message);
    const [open, recent] = await Promise.all([
      prisma.listeningThread.count({ where: { userId: user.id, status: { in: ['OPEN', 'ANSWERED'] } } }),
      prisma.listeningThread.count({ where: { userId: user.id, createdAt: { gte: day() } } }),
    ]);
    if (open >= MAX_OPEN_THREADS) throw new BadRequestError(`Vous avez déjà ${MAX_OPEN_THREADS} conversations en cours : poursuivez l'une d'elles ou attendez la réponse du club.`);
    if (recent >= MAX_NEW_THREADS_PER_DAY) throw new BadRequestError('Vous avez écrit plusieurs fois aujourd\'hui : réessaie demain, nous vous répondrons dès que possible.');

    const thread = await prisma.listeningThread.create({
      data: { userId: user.id, topic, status: 'OPEN', messages: { create: { authorId: user.id, fromStaff: false, body } } },
      include: { messages: true },
    });
    await notify(await presidentIds(), {
      title: '💬 Un jeune écrit au club',
      message: `${fullName(user)} · ${TOPICS[topic]}`,
      url: '/admin-frontend/#ecoute',
    });
    return { ...summary(thread), messages: thread.messages.map((m) => messageDto(m, user)) };
  }

  static async listMine(user) {
    const threads = await prisma.listeningThread.findMany({
      where: { userId: user.id },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 }, _count: { select: { messages: { where: { fromStaff: true, readAt: null } } } } },
    });
    const unread = threads.reduce((n, t) => n + t._count.messages, 0);
    return { unread, topics: TOPICS, threads: threads.map((t) => summary(t, { unread: t._count.messages })) };
  }

  static async getThread(user, id) {
    const thread = await prisma.listeningThread.findUnique({
      where: { id },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true, role: true } }, messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!thread) throw new NotFoundError('Conversation introuvable');
    const staff = isPresident(user);
    if (!staff && thread.userId !== user.id) throw new ForbiddenError('Cette conversation est privée');
    // On marque comme lus les messages de l'autre partie
    const unreadIds = thread.messages.filter((m) => !m.readAt && m.fromStaff !== staff).map((m) => m.id);
    if (unreadIds.length) await prisma.listeningMessage.updateMany({ where: { id: { in: unreadIds } }, data: { readAt: new Date() } });
    return {
      ...summary(thread),
      author: staff ? { id: thread.user.id, fullName: fullName(thread.user), email: thread.user.email } : undefined,
      messages: thread.messages.map((m) => messageDto(m, user)),
    };
  }

  static async reply(user, id, message) {
    const body = cleanBody(message);
    const thread = await prisma.listeningThread.findUnique({ where: { id }, include: { user: { select: { id: true, firstName: true, lastName: true } } } });
    if (!thread) throw new NotFoundError('Conversation introuvable');
    const staff = isPresident(user);
    if (!staff && thread.userId !== user.id) throw new ForbiddenError('Cette conversation est privée');
    const today = await prisma.listeningMessage.count({ where: { threadId: id, authorId: user.id, createdAt: { gte: day() } } });
    if (!staff && today >= MAX_MESSAGES_PER_THREAD_PER_DAY) throw new BadRequestError('Vous avez beaucoup écrit aujourd\'hui : laissez-nous le temps de vous répondre.');

    const created = await prisma.listeningMessage.create({ data: { threadId: id, authorId: user.id, fromStaff: staff, body } });
    // Réponse du club : « répondu » ; nouveau message du jeune : de nouveau « en attente » (même si la conversation était close)
    await prisma.listeningThread.update({ where: { id }, data: { status: staff ? 'ANSWERED' : 'OPEN', lastMessageAt: new Date() } });
    if (staff) {
      await notify([thread.userId], { title: '💬 Le club vous a répondu', message: body.slice(0, 140), url: '/profile.html#ecoute' });
      await AuditService.log({ userId: user.id, action: 'listening.reply', module: 'ecoute', resource: 'ListeningThread', resourceId: id, metadata: { topic: thread.topic } }).catch(() => {});
    } else {
      await notify(await presidentIds(), { title: '💬 Nouveau message d\'un jeune', message: `${fullName(thread.user)} · ${TOPICS[thread.topic] || thread.topic}`, url: '/admin-frontend/#ecoute' });
    }
    return messageDto(created, user);
  }

  // ----- Présidence -----
  static async adminList(user, { status } = {}) {
    if (!isPresident(user)) throw new ForbiddenError('Réservé à la Présidence');
    const where = STATUSES.includes(status) ? { status } : {};
    const threads = await prisma.listeningThread.findMany({
      where,
      orderBy: { lastMessageAt: 'desc' },
      take: 200,
      include: {
        user: { select: { id: true, firstName: true, lastName: true, email: true, role: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        _count: { select: { messages: { where: { fromStaff: false, readAt: null } } } },
      },
    });
    const counts = await prisma.listeningThread.groupBy({ by: ['status'], _count: true });
    return {
      counts: Object.fromEntries(STATUSES.map((s) => [s, counts.find((c) => c.status === s)?._count || 0])),
      threads: threads.map((t) => summary(t, { unread: t._count.messages, author: { id: t.user.id, fullName: fullName(t.user), email: t.user.email, member: t.user.role !== 'VISITOR' } })),
    };
  }

  static async setStatus(user, id, status) {
    if (!isPresident(user)) throw new ForbiddenError('Réservé à la Présidence');
    if (!['OPEN', 'CLOSED'].includes(status)) throw new BadRequestError('Statut invalide');
    const thread = await prisma.listeningThread.findUnique({ where: { id } });
    if (!thread) throw new NotFoundError('Conversation introuvable');
    await prisma.listeningThread.update({ where: { id }, data: { status } });
    await AuditService.log({ userId: user.id, action: status === 'CLOSED' ? 'listening.close' : 'listening.reopen', module: 'ecoute', resource: 'ListeningThread', resourceId: id }).catch(() => {});
    return { id, status };
  }
}

module.exports = ListeningService;
