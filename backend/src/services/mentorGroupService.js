const prisma = require('../config/database');
const AuditService = require('./auditService');
const NotificationService = require('./notificationService');
const MeetingService = require('./meetingService');
const logger = require('../utils/logger');
const { BadRequestError, ForbiddenError, NotFoundError, ConflictError } = require('../utils/errors');

/**
 * Mentorat collectif : un mentor anime un groupe de mentorés (places limitées).
 * - Les adhérents demandent à rejoindre ; le mentor du groupe ou la Présidence accepte ou refuse.
 * - Les séances sont des réunions en visio (invités, salle et rappels gérés par MeetingService).
 * - Un membre voit le groupe, ses séances et le nombre de places ; seuls le mentor et la Présidence voient la liste des personnes.
 */
const MENTOR_ROLE = 'MENTOR_EXPERT';
const GROUP_STATUSES = ['OPEN', 'CLOSED', 'ARCHIVED'];
const MAX_CAPACITY = 50;

const isPresident = (user) => user?.role === 'ULTRA_ADMIN';
const isMentor = (user) => (user?.adminRoles || []).includes(MENTOR_ROLE);
// Le mentorat est réservé aux adhérents du club (pas aux comptes gratuits)
const isAdherent = (user) => Boolean(user) && user.role !== 'VISITOR';
const fullName = (u) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);

const USER_SUMMARY = { id: true, firstName: true, lastName: true, avatarUrl: true };
const INCLUDE = {
  mentor: { select: USER_SUMMARY },
  members: { select: { id: true, userId: true, status: true, message: true, createdAt: true, decidedAt: true, user: { select: USER_SUMMARY } } },
  sessions: {
    orderBy: { meeting: { startsAt: 'asc' } },
    select: { id: true, topic: true, meeting: { select: { id: true, title: true, startsAt: true, durationMinutes: true, cancelledAt: true } } },
  },
};

async function notify(userId, payload) {
  try {
    await NotificationService.createNotification({ userId, type: 'SYSTEM', dedupeKey: null, ...payload });
  } catch (err) {
    logger.warn(`[Groupes de mentorat] notification non envoyée : ${err.message}`);
  }
}

const canManage = (user, group) => isPresident(user) || group.mentorId === user.id;
const activeCount = (group) => group.members.filter((m) => m.status === 'ACTIVE').length;

async function load(id) {
  const group = await prisma.mentorGroup.findUnique({ where: { id }, include: INCLUDE });
  if (!group) throw new NotFoundError('Groupe introuvable');
  return group;
}

function requireAdherent(user) {
  if (!isAdherent(user)) throw new ForbiddenError('Le mentorat est réservé aux adhérents du club');
}

function requireManager(user, group) {
  if (!canManage(user, group)) throw new ForbiddenError('Seuls le mentor du groupe et la Présidence peuvent faire cela');
}

/** Ce que voit chaque personne : les membres ne voient jamais les noms ni les messages des autres */
function dto(group, user) {
  const manage = canManage(user, group);
  const mine = group.members.find((m) => m.userId === user.id);
  const myStatus = mine ? mine.status : null;
  const seesSessions = manage || myStatus === 'ACTIVE';
  const active = activeCount(group);
  return {
    id: group.id,
    title: group.title,
    description: group.description,
    domain: group.domain,
    status: group.status,
    capacity: group.capacity,
    activeCount: active,
    placesLeft: Math.max(group.capacity - active, 0),
    mentor: { id: group.mentor.id, fullName: fullName(group.mentor), avatarUrl: group.mentor.avatarUrl || null },
    myStatus,
    canManage: manage,
    pendingCount: manage ? group.members.filter((m) => m.status === 'PENDING').length : undefined,
    members: manage
      ? group.members.map((m) => ({
        id: m.id, userId: m.userId, fullName: fullName(m.user), status: m.status, message: m.message, createdAt: m.createdAt,
      }))
      : undefined,
    sessions: seesSessions
      ? group.sessions.map((s) => ({
        id: s.id, topic: s.topic, meetingId: s.meeting.id, title: s.meeting.title, startsAt: s.meeting.startsAt,
        durationMinutes: s.meeting.durationMinutes, cancelled: Boolean(s.meeting.cancelledAt), visioUrl: `/visio.html?reunion=${s.meeting.id}`,
      }))
      : undefined,
  };
}

function cleanGroup(data, { partial = false } = {}) {
  const out = {};
  if (!partial || data.title !== undefined) {
    const title = String(data.title || '').trim();
    if (title.length < 3) throw new BadRequestError('Donnez un titre au groupe (3 caractères minimum)');
    out.title = title.slice(0, 120);
  }
  if (data.description !== undefined) out.description = String(data.description || '').trim().slice(0, 1500) || null;
  if (data.domain !== undefined) out.domain = String(data.domain || '').trim().slice(0, 100) || null;
  if (data.capacity !== undefined) {
    const capacity = Number(data.capacity);
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > MAX_CAPACITY) throw new BadRequestError(`Le nombre de places doit être compris entre 2 et ${MAX_CAPACITY}`);
    out.capacity = capacity;
  }
  return out;
}

class MentorGroupService {
  /** Groupes visibles : les groupes ouverts, ceux dont on est membre, ceux qu'on anime ; la Présidence voit tout */
  static async list(user) {
    requireAdherent(user);
    const groups = await prisma.mentorGroup.findMany({
      where: isPresident(user) ? {} : {
        OR: [
          { status: 'OPEN' },
          { mentorId: user.id },
          { members: { some: { userId: user.id, status: { in: ['PENDING', 'ACTIVE'] } } } },
        ],
      },
      include: INCLUDE,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 200,
    });
    return {
      canCreate: isPresident(user) || isMentor(user),
      isPresident: isPresident(user),
      groups: groups.filter((g) => g.status !== 'ARCHIVED' || canManage(user, g)).map((g) => dto(g, user)),
    };
  }

  static async create(user, data, meta = {}) {
    if (!isPresident(user) && !isMentor(user)) throw new ForbiddenError('Seuls les mentors et la Présidence créent un groupe');
    let mentorId = user.id;
    if (isPresident(user) && data.mentorId && data.mentorId !== user.id) {
      const mentor = await prisma.user.findFirst({
        where: { id: data.mentorId, isActive: true, adminRoles: { some: { status: 'APPROVED', isActive: true, role: { name: MENTOR_ROLE } } } },
        select: { id: true },
      });
      if (!mentor) throw new BadRequestError("Ce mentor n'existe pas ou n'est pas actif");
      mentorId = mentor.id;
    } else if (!isMentor(user)) {
      throw new BadRequestError('Choisissez le mentor qui animera ce groupe');
    }
    const fields = cleanGroup(data);
    const group = await prisma.mentorGroup.create({
      data: { ...fields, capacity: fields.capacity || 10, mentorId, createdById: user.id },
      include: INCLUDE,
    });
    await AuditService.log({ userId: user.id, action: 'mentor-group.create', module: 'mentoring', resource: 'MentorGroup', resourceId: group.id, metadata: { mentorId }, ...meta });
    if (mentorId !== user.id) await notify(mentorId, { title: '👥 Un groupe de mentorat vous est confié', message: `« ${group.title} » : vous animez ce groupe.`, url: '/groupes.html' });
    return dto(group, user);
  }

  static async update(user, id, data, meta = {}) {
    const group = await load(id);
    requireManager(user, group);
    const fields = cleanGroup(data, { partial: true });
    if (data.status !== undefined) {
      if (!GROUP_STATUSES.includes(data.status)) throw new BadRequestError('Statut invalide');
      fields.status = data.status;
    }
    if (fields.capacity !== undefined && fields.capacity < activeCount(group)) {
      throw new BadRequestError(`Le groupe compte déjà ${activeCount(group)} membres : choisissez au moins ce nombre de places`);
    }
    await prisma.mentorGroup.update({ where: { id }, data: fields });
    await AuditService.log({ userId: user.id, action: 'mentor-group.update', module: 'mentoring', resource: 'MentorGroup', resourceId: id, metadata: { fields: Object.keys(fields) }, ...meta });
    return dto(await load(id), user);
  }

  static async requestJoin(user, id, message) {
    requireAdherent(user);
    const group = await load(id);
    if (group.status !== 'OPEN') throw new BadRequestError("Ce groupe n'accepte plus de demandes");
    if (group.mentorId === user.id) throw new BadRequestError('Vous animez déjà ce groupe');
    const existing = group.members.find((m) => m.userId === user.id);
    if (existing && ['PENDING', 'ACTIVE'].includes(existing.status)) throw new ConflictError(existing.status === 'ACTIVE' ? 'Vous faites déjà partie de ce groupe' : 'Votre demande est déjà en attente');
    if (existing && existing.status === 'REFUSED') throw new ForbiddenError('Votre demande a déjà été examinée : contactez la Présidence');
    if (activeCount(group) >= group.capacity) throw new BadRequestError('Ce groupe est complet');
    const text = String(message || '').trim().slice(0, 600) || null;
    await prisma.mentorGroupMember.upsert({
      where: { groupId_userId: { groupId: id, userId: user.id } },
      update: { status: 'PENDING', message: text, decidedAt: null },
      create: { groupId: id, userId: user.id, message: text },
    });
    await notify(group.mentorId, { title: '👥 Nouvelle demande pour votre groupe', message: `${fullName(user)} souhaite rejoindre « ${group.title} ».`, url: '/groupes.html' });
    return dto(await load(id), user);
  }

  /** decision : ACCEPTED, REFUSED (demande en attente) ou REMOVED (retirer un membre) */
  static async decide(user, id, memberId, decision, meta = {}) {
    const group = await load(id);
    requireManager(user, group);
    const member = group.members.find((m) => m.id === memberId);
    if (!member) throw new NotFoundError('Demande introuvable');
    if (decision === 'ACCEPTED') {
      if (member.status !== 'PENDING') throw new BadRequestError("Cette demande n'est plus en attente");
      if (activeCount(group) >= group.capacity) throw new BadRequestError('Le groupe est complet : augmente le nombre de places pour accepter');
      await prisma.mentorGroupMember.update({ where: { id: memberId }, data: { status: 'ACTIVE', decidedAt: new Date() } });
      // Les séances à venir deviennent accessibles au nouveau membre
      const upcoming = group.sessions.filter((s) => !s.meeting.cancelledAt && new Date(s.meeting.startsAt) > new Date());
      if (upcoming.length) {
        await prisma.meetingInvitee.createMany({ data: upcoming.map((s) => ({ meetingId: s.meeting.id, userId: member.userId })), skipDuplicates: true });
      }
      await notify(member.userId, { title: '✅ Bienvenue dans le groupe', message: `Votre demande pour « ${group.title} » est acceptée.`, url: '/groupes.html' });
    } else if (decision === 'REFUSED') {
      if (member.status !== 'PENDING') throw new BadRequestError("Cette demande n'est plus en attente");
      await prisma.mentorGroupMember.update({ where: { id: memberId }, data: { status: 'REFUSED', decidedAt: new Date() } });
      await notify(member.userId, { title: 'Demande de groupe', message: `Votre demande pour « ${group.title} » n'a pas pu être retenue pour le moment.`, url: '/groupes.html' });
    } else if (decision === 'REMOVED') {
      if (member.status !== 'ACTIVE') throw new BadRequestError("Cette personne n'est pas membre du groupe");
      await MentorGroupService.#leave(group, member);
      await notify(member.userId, { title: 'Groupe de mentorat', message: `Vous ne faites plus partie de « ${group.title} ».`, url: '/groupes.html' });
    } else {
      throw new BadRequestError('Décision invalide');
    }
    await AuditService.log({ userId: user.id, action: `mentor-group.${decision.toLowerCase()}`, module: 'mentoring', resource: 'MentorGroup', resourceId: id, metadata: { memberId }, ...meta });
    return dto(await load(id), user);
  }

  static async leave(user, id) {
    const group = await load(id);
    const member = group.members.find((m) => m.userId === user.id && ['PENDING', 'ACTIVE'].includes(m.status));
    if (!member) throw new NotFoundError("Vous ne faites pas partie de ce groupe");
    await MentorGroupService.#leave(group, member);
    return dto(await load(id), user);
  }

  static async #leave(group, member) {
    await prisma.mentorGroupMember.update({ where: { id: member.id }, data: { status: 'LEFT', decidedAt: new Date() } });
    const upcoming = group.sessions.filter((s) => new Date(s.meeting.startsAt) > new Date()).map((s) => s.meeting.id);
    if (upcoming.length) await prisma.meetingInvitee.deleteMany({ where: { userId: member.userId, meetingId: { in: upcoming } } });
  }

  /** Planifie une séance : une réunion en visio, invités = membres actifs du groupe */
  static async scheduleSession(user, id, data, meta = {}) {
    const group = await load(id);
    requireManager(user, group);
    if (group.status === 'ARCHIVED') throw new BadRequestError('Ce groupe est archivé');
    const memberIds = group.members.filter((m) => m.status === 'ACTIVE').map((m) => m.userId);
    if (!memberIds.length) throw new BadRequestError("Le groupe n'a encore aucun membre : accepte d'abord des demandes");
    const topic = String(data.topic || '').trim().slice(0, 120) || null;
    const meeting = await MeetingService.create(user, {
      title: `${group.title}${topic ? ` — ${topic}` : ''}`,
      description: data.description || `Séance du groupe de mentorat « ${group.title} », animé par ${fullName(group.mentor)}.`,
      startsAt: data.startsAt,
      durationMinutes: data.durationMinutes,
      audiences: [],
      inviteeIds: memberIds,
    }, meta);
    await prisma.mentorGroupSession.create({ data: { groupId: id, meetingId: meeting.id, topic } });
    return dto(await load(id), user);
  }
}

module.exports = MentorGroupService;
