/**
 * Gestion des groupes du Salon : création, réglages, membres, demandes d'adhésion, admins de groupe.
 *  - Créer : la Présidence et les administrateurs (tous types) ; un mentor adhérent crée des groupes « proposés » ou « cachés » dont il devient admin.
 *  - Nommer ou révoquer un admin de groupe : la Présidence et les administrateurs, à tout moment (effet immédiat).
 *  - Admin de groupe : accepte ou refuse les demandes, retire ou bloque un membre, modère les messages, règle SON groupe.
 */
const prisma = require('../config/database');
const AuditService = require('./auditService');
const notificationService = require('./notificationService');
const logger = require('../utils/logger');
const { BadRequestError, ForbiddenError, NotFoundError, ConflictError } = require('../utils/errors');
const { isOverseer, isAdherent, isMentor } = require('./salonAccess');
const Salon = require('./salonService');

const VISIBILITIES = ['OPEN', 'LISTED', 'HIDDEN'];
const MAX_CAPACITY = 500;
const REASK_AFTER_REFUSAL_MS = 7 * 86400000;

const slugify = (value) => String(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const fullName = (u) => `${u.firstName} ${u.lastName}`.trim();
const USER_SELECT = { id: true, firstName: true, lastName: true };

async function notify(userId, payload) {
  try {
    await notificationService.createNotification({ userId, type: 'SYSTEM', dedupeKey: null, ...payload });
  } catch (error) {
    logger.warn(`[Groupes] notification non envoyée : ${error.message}`);
  }
}

const activeCount = (channelId) => prisma.chatMember.count({ where: { channelId, status: 'ACTIVE' } });

function requireGrouped(channel) {
  if (channel.visibility === 'OPEN') throw new BadRequestError('Ce salon est ouvert à tous les adhérents : il n\'a pas de liste de membres');
}

/** Personnes à prévenir d'une demande : les admins du groupe, à défaut la Présidence et les administrateurs */
async function managersOf(channelId) {
  const admins = await prisma.chatMember.findMany({ where: { channelId, role: 'ADMIN', status: 'ACTIVE', user: { isActive: true } }, select: { userId: true } });
  if (admins.length) return admins.map((a) => a.userId);
  return (await prisma.user.findMany({ where: { isActive: true, role: { in: ['ADMIN', 'ULTRA_ADMIN'] } }, select: { id: true } })).map((u) => u.id);
}

async function validUsers(ids) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((v) => typeof v === 'string'))].slice(0, 300);
  if (!wanted.length) return [];
  return (await prisma.user.findMany({ where: { id: { in: wanted }, isActive: true }, select: { id: true } })).map((u) => u.id);
}

class SalonGroupService {
  /** Personnes qu'on peut inviter ou nommer. La Présidence et les administrateurs voient tout le monde ; un admin de groupe cherche par nom. */
  static async candidates(user, { search, channelId } = {}) {
    if (!isOverseer(user)) {
      if (!channelId && !isMentor(user)) throw new ForbiddenError('Réservé aux admins de groupe');
      if (channelId) await Salon.loadChannel(channelId, user, 'manage');
    }
    const term = String(search || '').trim();
    if (!isOverseer(user) && term.length < 2) return [];
    const rows = await prisma.user.findMany({
      where: {
        isActive: true, id: { not: user.id },
        ...(term ? { OR: [{ firstName: { contains: term, mode: 'insensitive' } }, { lastName: { contains: term, mode: 'insensitive' } }] } : {}),
      },
      select: { ...USER_SELECT, role: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: isOverseer(user) ? 400 : 25,
    });
    return rows.map((u) => ({ id: u.id, name: fullName(u), free: u.role === 'VISITOR' }));
  }

  static async createChannel(user, input) {
    const overseer = isOverseer(user);
    if (!overseer && !(isMentor(user) && isAdherent(user))) throw new ForbiddenError('Seuls la Présidence, les administrateurs et les mentors créent un groupe');
    const visibility = VISIBILITIES.includes(input.visibility) ? input.visibility : (input.isPrivate ? 'HIDDEN' : 'OPEN');
    if (visibility === 'OPEN' && !overseer) throw new ForbiddenError('Un mentor crée des groupes proposés ou cachés, pas des salons ouverts à tous');
    const title = String(input.name || '').trim();
    if (title.length < 2) throw new BadRequestError('Donnez un nom au groupe');
    let slug = slugify(title) || 'salon';
    if (await prisma.chatChannel.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    const position = (await prisma.chatChannel.count()) + 1;
    const capacity = input.capacity == null || input.capacity === '' ? null : Number(input.capacity);
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 2 || capacity > MAX_CAPACITY)) throw new BadRequestError(`Le nombre de places doit être compris entre 2 et ${MAX_CAPACITY}`);

    const grouped = visibility !== 'OPEN';
    const memberIds = grouped ? await validUsers(input.memberIds) : [];
    const adminIds = new Set(grouped && overseer ? await validUsers(input.adminIds) : []);
    // Le mentor qui crée son groupe en devient l'admin ; l'invitation d'une personne le rejoint
    if (grouped && !overseer) adminIds.add(user.id);
    adminIds.forEach((id) => { if (!memberIds.includes(id)) memberIds.push(id); });
    if (visibility === 'HIDDEN' && !memberIds.length) throw new BadRequestError('Choisissez au moins une personne pour un groupe caché');
    if (capacity !== null && memberIds.length > capacity) throw new BadRequestError('Plus de personnes choisies que de places');

    const now = new Date();
    const channel = await prisma.chatChannel.create({
      data: {
        slug, name: title.slice(0, 60), description: input.description ? String(input.description).slice(0, 200) : null,
        icon: String(input.icon || (visibility === 'HIDDEN' ? '🔒' : visibility === 'LISTED' ? '👥' : '💬')).slice(0, 8),
        staffOnlyPost: Boolean(input.staffOnlyPost) && !grouped && overseer,
        publicRead: Boolean(input.publicRead) && overseer && !grouped,
        visibility, isPrivate: grouped, position, capacity: grouped ? capacity : null,
        domain: input.domain ? String(input.domain).trim().slice(0, 100) || null : null,
        ...(grouped ? { members: { create: memberIds.map((userId) => ({ userId, role: adminIds.has(userId) ? 'ADMIN' : 'MEMBER', grantedById: adminIds.has(userId) ? user.id : null, grantedAt: adminIds.has(userId) ? now : null })) } } : {}),
      },
    });
    await AuditService.log({ userId: user.id, action: 'salon.group_created', module: 'salon', resource: 'ChatChannel', resourceId: channel.id, metadata: { visibility, admins: [...adminIds] } });
    await Promise.all(memberIds.filter((id) => id !== user.id).map((id) => notify(id, {
      title: adminIds.has(id) ? '👥 Vous administrez un groupe' : '👥 Vous avez été ajouté à un groupe',
      message: `« ${channel.name} » : retrouvez-le dans le Salon.`, url: `salon.html?salon=${encodeURIComponent(channel.slug)}`,
    })));
    return channel;
  }

  static async updateChannel(user, id, patch) {
    const { channel, access } = await Salon.loadChannel(id, user, 'manage');
    const overseer = isOverseer(user);
    const data = {};
    if (patch.name !== undefined) {
      data.name = String(patch.name).trim().slice(0, 60);
      if (data.name.length < 2) throw new BadRequestError('Donnez un nom au groupe');
    }
    if (patch.description !== undefined) data.description = patch.description ? String(patch.description).slice(0, 200) : null;
    if (patch.icon !== undefined) data.icon = String(patch.icon).slice(0, 8) || '💬';
    if (patch.domain !== undefined) data.domain = patch.domain ? String(patch.domain).trim().slice(0, 100) || null : null;
    if (patch.capacity !== undefined) {
      if (patch.capacity === null) data.capacity = null;
      else {
        const capacity = Number(patch.capacity);
        if (!Number.isInteger(capacity) || capacity < 2 || capacity > MAX_CAPACITY) throw new BadRequestError(`Le nombre de places doit être compris entre 2 et ${MAX_CAPACITY}`);
        const active = await activeCount(id);
        if (capacity < active) throw new BadRequestError(`Le groupe compte déjà ${active} membres : choisissez au moins ce nombre de places`);
        data.capacity = capacity;
      }
    }
    if (patch.visibility !== undefined) {
      if (!VISIBILITIES.includes(patch.visibility)) throw new BadRequestError('Visibilité invalide');
      // Passer de ou vers « ouvert à tous » change qui peut lire : réservé à la Présidence et aux administrateurs
      if ((patch.visibility === 'OPEN' || channel.visibility === 'OPEN') && !overseer) throw new ForbiddenError('Seuls la Présidence et les administrateurs changent l\'ouverture d\'un salon à tous les adhérents');
      data.visibility = patch.visibility;
      data.isPrivate = patch.visibility !== 'OPEN';
    }
    if (patch.staffOnlyPost !== undefined) {
      if (!overseer) throw new ForbiddenError('Seuls la Présidence et les administrateurs fixent les salons d\'annonces');
      data.staffOnlyPost = Boolean(patch.staffOnlyPost);
    }
    if (patch.publicRead !== undefined) {
      if (!overseer) throw new ForbiddenError('Seuls la Présidence et les administrateurs ouvrent la lecture aux comptes gratuits');
      data.publicRead = Boolean(patch.publicRead);
    }
    if (patch.isArchived !== undefined) {
      if (!overseer) throw new ForbiddenError('Seuls la Présidence et les administrateurs archivent un salon');
      data.isArchived = Boolean(patch.isArchived);
    }
    if (!Object.keys(data).length) return channel;
    const updated = await prisma.chatChannel.update({ where: { id }, data });
    await AuditService.log({ userId: user.id, action: 'salon.group_updated', module: 'salon', resource: 'ChatChannel', resourceId: id, metadata: { fields: Object.keys(data), byGroupAdmin: access.channelAdmin && !overseer } });
    return updated;
  }

  /** Remet les salons dans l'ordre voulu (Présidence et administrateurs) */
  static async reorder(user, orderedIds) {
    if (!isOverseer(user)) throw new ForbiddenError('Seuls la Présidence et les administrateurs remettent les salons en ordre');
    const ids = [...new Set(orderedIds)];
    const existing = await prisma.chatChannel.findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (existing.length !== ids.length) throw new BadRequestError('Salon inconnu dans la liste');
    await prisma.$transaction(ids.map((id, index) => prisma.chatChannel.update({ where: { id }, data: { position: index + 1 } })));
    return { ordered: ids.length };
  }

  /** Membres, demandes en attente et personnes bloquées (visible des admins du groupe et des superviseurs) */
  static async getMembers(user, channelId) {
    const { channel } = await Salon.loadChannel(channelId, user, 'manage');
    requireGrouped(channel);
    const rows = await prisma.chatMember.findMany({
      where: { channelId, status: { in: ['ACTIVE', 'PENDING', 'BLOCKED'] } },
      select: { id: true, userId: true, role: true, status: true, message: true, addedAt: true, grantedAt: true, user: { select: { ...USER_SELECT, role: true } } },
    });
    const order = { PENDING: 0, ACTIVE: 1, BLOCKED: 2 };
    return {
      canAppoint: isOverseer(user),
      capacity: channel.capacity,
      members: rows.map((r) => ({
        id: r.id, userId: r.userId, name: fullName(r.user), role: r.role, status: r.status, message: r.message,
        since: r.addedAt, adminSince: r.grantedAt, free: r.user.role === 'VISITOR',
      })).sort((a, b) => order[a.status] - order[b.status] || (a.role === 'ADMIN' ? -1 : 0) - (b.role === 'ADMIN' ? -1 : 0) || a.name.localeCompare(b.name, 'fr')),
    };
  }

  /** Ajoute des personnes d'office (sans demande) : elles deviennent membres actives */
  static async addMembers(user, channelId, userIds) {
    const { channel } = await Salon.loadChannel(channelId, user, 'manage');
    requireGrouped(channel);
    const wanted = await validUsers(userIds);
    if (!wanted.length) throw new BadRequestError('Choisissez au moins une personne');
    const current = await prisma.chatMember.findMany({ where: { channelId, userId: { in: wanted } } });
    const byUser = new Map(current.map((m) => [m.userId, m]));
    const toAdd = wanted.filter((id) => byUser.get(id)?.status !== 'ACTIVE' && byUser.get(id)?.status !== 'BLOCKED');
    if (channel.capacity && (await activeCount(channelId)) + toAdd.length > channel.capacity) throw new BadRequestError('Le groupe n\'a pas assez de places');
    await Promise.all(toAdd.map((userId) => prisma.chatMember.upsert({
      where: { channelId_userId: { channelId, userId } },
      update: { status: 'ACTIVE', role: 'MEMBER', decidedAt: new Date() },
      create: { channelId, userId, status: 'ACTIVE' },
    })));
    await Promise.all(toAdd.map((id) => notify(id, { title: '👥 Vous avez été ajouté à un groupe', message: `« ${channel.name} » : retrouvez-le dans le Salon.`, url: `salon.html?salon=${encodeURIComponent(channel.slug)}` })));
    await AuditService.log({ userId: user.id, action: 'salon.members_added', module: 'salon', resource: 'ChatChannel', resourceId: channelId, metadata: { count: toAdd.length } });
    return { added: toAdd.length, skipped: wanted.length - toAdd.length };
  }

  /** Nomme (ADMIN) ou révoque (MEMBER) un admin de groupe. Présidence et administrateurs seulement, effet immédiat. */
  static async setRole(user, channelId, userId, role, meta = {}) {
    if (!isOverseer(user)) throw new ForbiddenError('Seuls la Présidence et les administrateurs nomment ou révoquent les admins de groupe');
    if (!['ADMIN', 'MEMBER'].includes(role)) throw new BadRequestError('Rôle invalide');
    const { channel } = await Salon.loadChannel(channelId, user, 'manage');
    requireGrouped(channel);
    const target = await prisma.user.findFirst({ where: { id: userId, isActive: true }, select: USER_SELECT });
    if (!target) throw new NotFoundError('Personne introuvable');
    const existing = await prisma.chatMember.findUnique({ where: { channelId_userId: { channelId, userId } } });
    if (existing?.status === 'BLOCKED') throw new ForbiddenError('Cette personne est bloquée dans le groupe : débloquez-la d\'abord');
    if (role === 'MEMBER' && (!existing || existing.role !== 'ADMIN')) return { changed: false };
    if (role === 'ADMIN') {
      if (!existing || existing.status !== 'ACTIVE') {
        if (channel.capacity && (await activeCount(channelId)) >= channel.capacity) throw new BadRequestError('Le groupe est complet');
      }
      await prisma.chatMember.upsert({
        where: { channelId_userId: { channelId, userId } },
        update: { role: 'ADMIN', status: 'ACTIVE', grantedById: user.id, grantedAt: new Date(), decidedAt: new Date() },
        create: { channelId, userId, role: 'ADMIN', status: 'ACTIVE', grantedById: user.id, grantedAt: new Date() },
      });
      await notify(userId, { title: '🛡️ Vous administrez un groupe', message: `Vous êtes admin de « ${channel.name} » : demandes, membres, messages.`, url: `salon.html?salon=${encodeURIComponent(channel.slug)}` });
    } else {
      await prisma.chatMember.update({ where: { channelId_userId: { channelId, userId } }, data: { role: 'MEMBER', grantedById: null, grantedAt: null } });
      await notify(userId, { title: 'Groupe', message: `Vous n'administrez plus « ${channel.name} ». Vous en restez membre.`, url: `salon.html?salon=${encodeURIComponent(channel.slug)}` });
    }
    await AuditService.log({ userId: user.id, action: role === 'ADMIN' ? 'salon.admin_granted' : 'salon.admin_revoked', module: 'salon', resource: 'ChatChannel', resourceId: channelId, metadata: { targetId: userId }, ...meta });
    return { changed: true, role };
  }

  /** decision : ACCEPTED | REFUSED (demande en attente) ; REMOVED (retirer) ; BLOCKED ; UNBLOCKED */
  static async decide(user, channelId, memberId, decision, meta = {}) {
    const { channel } = await Salon.loadChannel(channelId, user, 'manage');
    requireGrouped(channel);
    const member = await prisma.chatMember.findUnique({ where: { id: memberId } });
    if (!member || member.channelId !== channelId) throw new NotFoundError('Demande introuvable');
    if (member.userId === user.id) throw new BadRequestError('Vous ne pouvez pas agir sur votre propre place');
    const overseer = isOverseer(user);
    // Un admin de groupe ne touche pas à un autre admin : c'est à la Présidence ou aux administrateurs de le révoquer
    if (member.role === 'ADMIN' && !overseer && ['REMOVED', 'BLOCKED'].includes(decision)) throw new ForbiddenError('Seules la Présidence et les administrateurs retirent un admin de groupe');
    const now = new Date();
    if (decision === 'ACCEPTED') {
      if (member.status !== 'PENDING') throw new BadRequestError('Cette demande n\'est plus en attente');
      if (channel.capacity && (await activeCount(channelId)) >= channel.capacity) throw new BadRequestError('Le groupe est complet : augmentez le nombre de places pour accepter');
      await prisma.chatMember.update({ where: { id: memberId }, data: { status: 'ACTIVE', decidedAt: now } });
      await notify(member.userId, { title: '✅ Bienvenue dans le groupe', message: `Votre demande pour « ${channel.name} » est acceptée.`, url: `salon.html?salon=${encodeURIComponent(channel.slug)}` });
    } else if (decision === 'REFUSED') {
      if (member.status !== 'PENDING') throw new BadRequestError('Cette demande n\'est plus en attente');
      await prisma.chatMember.update({ where: { id: memberId }, data: { status: 'REFUSED', decidedAt: now } });
      await notify(member.userId, { title: 'Demande de groupe', message: `Votre demande pour « ${channel.name} » n'a pas pu être retenue pour le moment.`, url: 'salon.html' });
    } else if (decision === 'REMOVED') {
      if (member.status !== 'ACTIVE') throw new BadRequestError('Cette personne n\'est pas membre du groupe');
      await prisma.chatMember.update({ where: { id: memberId }, data: { status: 'LEFT', role: 'MEMBER', decidedAt: now } });
      await notify(member.userId, { title: 'Groupe', message: `Vous ne faites plus partie de « ${channel.name} ».`, url: 'salon.html' });
    } else if (decision === 'BLOCKED') {
      await prisma.chatMember.update({ where: { id: memberId }, data: { status: 'BLOCKED', role: 'MEMBER', decidedAt: now } });
    } else if (decision === 'UNBLOCKED') {
      if (member.status !== 'BLOCKED') throw new BadRequestError('Cette personne n\'est pas bloquée');
      await prisma.chatMember.update({ where: { id: memberId }, data: { status: 'LEFT', decidedAt: now } });
    } else {
      throw new BadRequestError('Décision invalide');
    }
    // Une personne qui n'a plus accès ne garde ni pastille « non lu » ni sourdine sur ce groupe
    if (['REMOVED', 'BLOCKED'].includes(decision)) await prisma.chatRead.deleteMany({ where: { channelId, userId: member.userId } });
    await AuditService.log({ userId: user.id, action: `salon.member_${decision.toLowerCase()}`, module: 'salon', resource: 'ChatChannel', resourceId: channelId, metadata: { targetId: member.userId }, ...meta });
    return SalonGroupService.getMembers(user, channelId);
  }

  /** Demande à rejoindre un groupe proposé (tout compte connecté, y compris gratuit) */
  static async requestJoin(user, channelId, message) {
    const channel = await prisma.chatChannel.findUnique({ where: { id: channelId } });
    // Un groupe caché ou archivé n'existe pas pour qui n'y est pas invité
    if (!channel || channel.isArchived || channel.visibility !== 'LISTED') throw new NotFoundError('Groupe introuvable');
    const existing = await prisma.chatMember.findUnique({ where: { channelId_userId: { channelId, userId: user.id } } });
    if (existing?.status === 'BLOCKED') throw new NotFoundError('Groupe introuvable');
    if (existing?.status === 'ACTIVE') throw new ConflictError('Vous faites déjà partie de ce groupe');
    if (existing?.status === 'PENDING') throw new ConflictError('Votre demande est déjà en attente');
    if (existing?.status === 'REFUSED' && existing.decidedAt && Date.now() - existing.decidedAt.getTime() < REASK_AFTER_REFUSAL_MS) {
      throw new ForbiddenError('Votre demande a été examinée récemment : vous pourrez la renouveler dans quelques jours');
    }
    if (channel.capacity && (await activeCount(channelId)) >= channel.capacity) throw new BadRequestError('Ce groupe est complet');
    const text = String(message || '').trim().slice(0, 600) || null;
    await prisma.chatMember.upsert({
      where: { channelId_userId: { channelId, userId: user.id } },
      update: { status: 'PENDING', role: 'MEMBER', message: text, decidedAt: null },
      create: { channelId, userId: user.id, status: 'PENDING', message: text },
    });
    const who = fullName(user) || 'Une personne';
    await Promise.all((await managersOf(channelId)).map((id) => notify(id, {
      title: '👥 Nouvelle demande pour votre groupe', message: `${who} souhaite rejoindre « ${channel.name} ».`, url: `salon.html?salon=${encodeURIComponent(channel.slug)}`,
    })));
    return { status: 'PENDING' };
  }

  static async leave(user, channelId) {
    const member = await prisma.chatMember.findUnique({ where: { channelId_userId: { channelId, userId: user.id } } });
    if (!member || !['PENDING', 'ACTIVE'].includes(member.status)) throw new NotFoundError('Vous ne faites pas partie de ce groupe');
    await prisma.chatMember.update({ where: { id: member.id }, data: { status: 'LEFT', role: 'MEMBER', decidedAt: new Date() } });
    await prisma.chatRead.deleteMany({ where: { channelId, userId: user.id } });
    return { left: true };
  }

  /** Planifie une rencontre en visio réservée aux membres du groupe */
  static async scheduleMeeting(user, channelId, data, meta = {}) {
    const { channel } = await Salon.loadChannel(channelId, user, 'manage');
    requireGrouped(channel);
    return require('./meetingService').createChannelMeeting(user, channel, data, meta);
  }
}

module.exports = SalonGroupService;
