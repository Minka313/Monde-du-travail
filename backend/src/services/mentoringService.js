/**
 * @file mentoringService.js
 * @description Espace Mentor : binômes de mentorat, formations animées, comptes rendus
 * soumis à la Présidence et messagerie de coordination mentor ↔ Présidence.
 *
 * Un mentor est un compte doté du rôle MENTOR_EXPERT (approuvé et actif).
 * La Présidence est l'Ultra Admin. Les comptes rendus contiennent des informations
 * sur les mentorés : seuls leur auteur et la Présidence les lisent.
 */

const prisma = require('../config/database');
const { NotFoundError, BadRequestError, ForbiddenError } = require('../utils/errors');
const { MENTOR_TEMPLATES } = require('../config/reportTemplates');
const ReportService = require('./reportService');
const FormationService = require('./formationService');
const { summary: goalsSummary } = require('./mentorshipGoalService');
const NotificationService = require('./notificationService');
const AuditService = require('./auditService');
const logger = require('../utils/logger');
const crypto = require('crypto');
const JaasService = require('./jaasService');
const EmailService = require('./emailService');

const { sanitizeContent, missingRequired } = ReportService._internal;
const MENTOR_ROLE = 'MENTOR_EXPERT';
const EDITABLE = ['DRAFT', 'NEEDS_CHANGES'];
const MENTORSHIP_STATUSES = ['ACTIVE', 'PAUSED', 'ENDED'];
const REGISTRATION_STATUSES = ['PENDING', 'CONFIRMED', 'ATTENDED', 'CANCELLED'];
const USER_SUMMARY = { id: true, firstName: true, lastName: true, email: true, avatarUrl: true };
const fullName = (u) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);

const isPresident = (user) => user?.role === 'ULTRA_ADMIN';
// Le mentorat est réservé aux adhérents du club (pas aux comptes gratuits)
const isAdherent = (user) => Boolean(user) && user.role !== 'VISITOR';
const REQUEST_FORMATS = ['Peu importe', 'Présentiel', 'Visio', 'Téléphone', 'WhatsApp'];
const SESSION_FORMATS = ['Visio du club', 'Présentiel', 'Téléphone', 'WhatsApp', 'Autre lien'];
const SESSION_STATUSES = ['PLANNED', 'DONE', 'CANCELLED'];
const VISIO_DOMAIN = 'meet.jit.si';
const siteBase = () => (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
const frDateTime = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar' });

// Profil public du mentor (pour ses mentorés et la Présidence) : jamais d'e-mail ni de téléphone
const PROFILE_FIELDS = ['headline', 'organization', 'domains', 'bio', 'experience', 'linkedinUrl', 'city', 'languages'];
function mentorProfileDto(profile) {
  if (!profile) return null;
  return { ...Object.fromEntries(PROFILE_FIELDS.map((k) => [k, profile[k] || null])), isPublic: Boolean(profile.isPublic) };
}

function sessionDto(session) {
  return {
    id: session.id,
    mentorshipId: session.mentorshipId,
    scheduledAt: session.scheduledAt,
    durationMinutes: session.durationMinutes,
    format: session.format,
    place: session.place,
    topic: session.topic,
    status: session.status,
    visioLive: session.visioStatus === 'LIVE',
    menteeRating: session.menteeRating ?? null,
    feedbackAt: session.feedbackAt || null,
    visioUrl: session.format === 'Visio du club' ? `/visio.html?seance=${session.id}` : null,
  };
}

// Mentor du binôme, mentoré ou Présidence
async function sessionWithAccess(user, id) {
  const session = await prisma.mentorSession.findUnique({
    where: { id },
    include: { mentorship: { include: { mentor: { select: USER_SUMMARY }, mentee: { select: USER_SUMMARY } } } },
  });
  if (!session) throw new NotFoundError('Séance introuvable');
  const isMentorOfPair = session.mentorship.mentorId === user?.id;
  const isMentee = Boolean(user?.id) && session.mentorship.menteeId === user.id;
  if (!isMentorOfPair && !isMentee && !isPresident(user)) throw new ForbiddenError('Cette séance ne vous concerne pas');
  return { session, isHost: isMentorOfPair || isPresident(user) };
}
const isMentor = (user) => (user?.adminRoles || []).includes(MENTOR_ROLE);

function requireMentorOrPresident(user) {
  if (!isMentor(user) && !isPresident(user)) throw new ForbiddenError('Espace réservé aux mentors et à la Présidence');
}

function requirePresident(user) {
  if (!isPresident(user)) throw new ForbiddenError('Action réservée à la Présidence');
}

async function presidentIds() {
  const users = await prisma.user.findMany({ where: { role: 'ULTRA_ADMIN', isActive: true }, select: { id: true } });
  return users.map((u) => u.id);
}

async function notify(userIds, payload) {
  for (const userId of new Set(userIds)) {
    try {
      await NotificationService.createNotification({ userId, type: 'SYSTEM', ...payload });
    } catch (error) {
      logger.error(`[Mentorat] Notification impossible pour ${userId} : ${error.message}`);
    }
  }
}

// Comptes dotés du rôle MENTOR_EXPERT effectif
async function mentorUserIds() {
  const roles = await prisma.userAdminRole.findMany({
    where: {
      isActive: true,
      status: 'APPROVED',
      role: { name: MENTOR_ROLE },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { userId: true },
  });
  return [...new Set(roles.map((r) => r.userId))];
}

async function assertTrainer(user, formationId) {
  if (isPresident(user)) return;
  const link = await prisma.formationTrainer.findUnique({ where: { formationId_userId: { formationId, userId: user.id } } });
  if (!link) throw new ForbiddenError('Vous n\'animez pas cette formation');
}

// ===== Présentation des comptes rendus (format compatible avec ReportView) =====

function reportDto(report, user) {
  const isAuthor = report.authorId === user.id;
  const subject = report.kind === 'MENTORAT'
    ? `Mentorat · ${report.mentorship?.menteeName || 'mentoré'}`
    : `Formation · ${report.formation?.title || 'session'}`;
  return {
    id: report.id,
    kind: report.kind,
    templateKey: report.kind,
    title: report.title,
    status: report.status,
    content: report.content,
    attachments: report.attachments || [],
    incomeTotal: 0,
    expenseTotal: 0,
    periodLabel: null,
    submittedAt: report.submittedAt,
    reviewedAt: report.reviewedAt,
    reviewComment: report.reviewComment,
    reviewedBy: fullName(report.reviewedBy),
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    mentorship: report.mentorship ? { id: report.mentorship.id, menteeName: report.mentorship.menteeName } : null,
    formation: report.formation ? { id: report.formation.id, title: report.formation.title, slug: report.formation.slug } : null,
    // Champs attendus par ReportView (rendu et PDF partagés avec les rapports du bureau)
    position: { id: report.kind, title: subject },
    author: { id: report.author.id, fullName: fullName(report.author), avatarUrl: report.author.avatarUrl },
    events: report.history || [],
    permissions: {
      edit: isAuthor && EDITABLE.includes(report.status),
      submit: isAuthor && EDITABLE.includes(report.status),
      delete: (isAuthor && report.status === 'DRAFT') || isPresident(user),
      review: isPresident(user) && !isAuthor && report.status === 'SUBMITTED',
    },
  };
}

const REPORT_INCLUDE = {
  author: { select: USER_SUMMARY },
  reviewedBy: { select: USER_SUMMARY },
  mentorship: { select: { id: true, menteeName: true, mentorId: true } },
  formation: { select: { id: true, title: true, slug: true } },
};

function historyEntry(user, action, comment = null) {
  return { action, actorId: user.id, actor: fullName(user), comment, createdAt: new Date().toISOString() };
}

class MentoringService {
  static isMentor(user) { return isMentor(user); }

  /** Vue d'ensemble de l'espace : rôle, binômes, formations, compteurs. */
  static async getContext(user) {
    requireMentorOrPresident(user);
    const president = isPresident(user);
    const [mentorships, trainings, unread, toReview] = await Promise.all([
      prisma.mentorship.findMany({
        where: president ? {} : { mentorId: user.id },
        include: {
          mentor: { select: USER_SUMMARY },
          mentee: { select: USER_SUMMARY },
          reports: { select: { id: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
          sessions: { where: { status: 'PLANNED', scheduledAt: { gte: new Date(Date.now() - 3 * 3600000) } }, orderBy: { scheduledAt: 'asc' }, take: 5 },
          objectives: { select: { status: true } },
        },
        orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
      }),
      prisma.formation.findMany({
        where: president ? {} : { trainers: { some: { userId: user.id } } },
        select: {
          id: true, slug: true, title: true, icon: true, status: true, startDate: true, endDate: true, location: true,
          visioStatus: true, visioScheduledAt: true,
          trainers: { select: { user: { select: USER_SUMMARY } } },
          _count: { select: { registrations: true } },
        },
        orderBy: { title: 'asc' },
      }),
      president
        ? prisma.staffMessage.count({ where: { readAt: null, authorId: { not: user.id } } })
        : prisma.staffMessage.count({ where: { threadUserId: user.id, authorId: { not: user.id }, readAt: null } }),
      president ? prisma.mentorReport.count({ where: { status: 'SUBMITTED', authorId: { not: user.id } } }) : 0,
    ]);
    const [pendingRequests, openSuggestions, pendingApplications] = await Promise.all([
      president ? prisma.mentorRequest.count({ where: { status: 'PENDING' } }) : 0,
      president ? prisma.contentSuggestion.count({ where: { status: 'OPEN' } }) : 0,
      president ? prisma.mentorApplication.count({ where: { status: 'PENDING' } }) : 0,
    ]);

    // Note moyenne donnée par les mentorés à chaque binôme (le commentaire reste à la Présidence)
    const ratings = await prisma.mentorSession.groupBy({
      by: ['mentorshipId'],
      where: { mentorshipId: { in: mentorships.map((m) => m.id) }, menteeRating: { not: null } },
      _avg: { menteeRating: true },
      _count: { menteeRating: true },
    });
    const ratingOf = Object.fromEntries(ratings.map((r) => [r.mentorshipId, { average: Math.round((r._avg.menteeRating || 0) * 10) / 10, count: r._count.menteeRating }]));

    const ownProfile = isMentor(user) ? await prisma.mentorProfile.findUnique({ where: { userId: user.id }, select: { headline: true, domains: true, bio: true, isPublic: true, directoryDeclinedAt: true } }) : null;

    return {
      isMentor: isMentor(user),
      isPresident: president,
      profileComplete: Boolean(ownProfile?.headline && ownProfile?.domains && ownProfile?.bio),
      profilePublic: Boolean(ownProfile?.isPublic),
      directoryDeclined: Boolean(ownProfile?.directoryDeclinedAt),
      stats: president ? await MentoringService.presidentStats(mentorships, pendingRequests) : null,
      templates: MENTOR_TEMPLATES,
      unreadMessages: unread,
      pendingReview: toReview,
      pendingRequests,
      openSuggestions,
      pendingApplications,
      mentorships: mentorships.map((m) => ({
        id: m.id,
        status: m.status,
        goals: m.goals,
        objectives: goalsSummary(m.objectives),
        startDate: m.startDate,
        endDate: m.endDate,
        mentor: { id: m.mentor.id, fullName: fullName(m.mentor) },
        mentee: m.mentee ? { id: m.mentee.id, fullName: fullName(m.mentee), email: m.mentee.email } : null,
        menteeName: m.menteeName,
        menteeContact: m.menteeContact,
        reportsCount: m.reports.length,
        lastReportAt: m.reports[0]?.createdAt || null,
        upcomingSessions: m.sessions.map(sessionDto),
        rating: ratingOf[m.id] || null,
      })),
      sessionFormats: SESSION_FORMATS,
      formations: trainings.map((f) => ({
        id: f.id,
        slug: f.slug,
        title: f.title,
        icon: f.icon,
        status: f.status,
        startDate: f.startDate,
        endDate: f.endDate,
        location: f.location,
        visioStatus: f.visioStatus,
        visioScheduledAt: f.visioScheduledAt,
        registrationsCount: f._count.registrations,
        trainers: f.trainers.map((t) => ({ id: t.user.id, fullName: fullName(t.user) })),
      })),
    };
  }

  // ===== Mentors et binômes (Présidence) =====

  static async listMentors(user) {
    requirePresident(user);
    const ids = await mentorUserIds();
    const users = await prisma.user.findMany({
      where: { id: { in: ids } },
      select: {
        ...USER_SUMMARY,
        mentorProfile: true,
        _count: { select: { mentorships: true, formationTrainings: true, mentorReports: true } },
      },
      orderBy: { firstName: 'asc' },
    });
    const apology = await MentoringService.apologySentMap();
    return users.map((u) => ({
      id: u.id,
      fullName: fullName(u),
      email: u.email,
      avatarUrl: u.avatarUrl,
      apologySentAt: apology[u.id] || null,
      mentorshipsCount: u._count.mentorships,
      formationsCount: u._count.formationTrainings,
      reportsCount: u._count.mentorReports,
      profile: mentorProfileDto(u.mentorProfile),
      directoryDeclined: Boolean(u.mentorProfile?.directoryDeclinedAt),
    }));
  }

  /**
   * La Présidence enregistre le refus d'un mentor (reçu par écrit) : il quitte l'annuaire et n'est plus jamais invité.
   * Elle ne peut pas, à l'inverse, publier un mentor à sa place.
   */
  static async setDirectoryDecline(user, mentorId, declined) {
    requirePresident(user);
    const ids = await mentorUserIds();
    if (!ids.includes(mentorId)) throw new NotFoundError('Mentor introuvable');
    const data = declined ? { directoryDeclinedAt: new Date(), isPublic: false } : { directoryDeclinedAt: null };
    await prisma.mentorProfile.upsert({ where: { userId: mentorId }, update: data, create: { userId: mentorId, ...data } });
    return { mentorId, declined: Boolean(declined) };
  }

  /**
   * Invite les mentors à choisir pour l'annuaire public (e-mail). La Présidence ne peut pas publier un mentor à sa place :
   * seul le mentor coche son accord dans « Mon profil ». Sans mentorId : tous ceux qui n'apparaissent pas encore.
   */
  static async inviteToDirectory(user, { mentorId } = {}) {
    requirePresident(user);
    const ids = await mentorUserIds();
    if (mentorId && !ids.includes(mentorId)) throw new NotFoundError('Mentor introuvable');
    const targets = await prisma.user.findMany({
      where: { id: { in: mentorId ? [mentorId] : ids }, isActive: true, mentorProfile: { is: { isPublic: false, directoryDeclinedAt: null } } },
      select: { id: true, email: true, firstName: true },
    });
    const withoutProfile = await prisma.user.findMany({
      where: { id: { in: mentorId ? [mentorId] : ids }, isActive: true, mentorProfile: null },
      select: { id: true, email: true, firstName: true },
    });
    const list = [...targets, ...withoutProfile];
    let sent = 0;
    for (const m of list) {
      try {
        await EmailService.notifyMentorDirectoryInvite({ to: m.email, firstName: m.firstName });
        sent += 1;
      } catch (error) {
        logger.warn(`Invitation annuaire non envoyée (${m.id}) : ${error.message}`);
      }
    }
    return { sent, total: list.length };
  }

  /**
   * Lettre d'excuses du président, à envoyer UNE SEULE FOIS à chaque mentor choisi. Le registre des envois est conservé en base
   * (clé « mentors.apologySent ») : un mentor déjà servi est ignoré, même si l'on clique deux fois ou si l'on revient plus tard.
   */
  static async sendApologyEmail(user, { mentorIds }) {
    requirePresident(user);
    const KEY = 'mentors.apologySent';
    const valid = new Set(await mentorUserIds());
    const wanted = [...new Set(mentorIds)];
    if (wanted.some((id) => !valid.has(id))) throw new NotFoundError('Mentor introuvable');
    const users = await prisma.user.findMany({ where: { id: { in: wanted }, isActive: true }, select: { id: true, email: true } });

    // Réserve la place du mentor dans le registre avant l'envoi (écriture conditionnelle : pas de double envoi en cas de double clic)
    const claim = async (id) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const row = await prisma.setting.findUnique({ where: { key: KEY } });
        const map = row ? JSON.parse(row.value || '{}') : {};
        if (map[id]) return false;
        const next = JSON.stringify({ ...map, [id]: new Date().toISOString() });
        if (!row) {
          try { await prisma.setting.create({ data: { key: KEY, value: next, category: 'mentors', label: 'Lettre d\'excuses aux mentors : envois effectués' } }); return true; } catch (_) { continue; }
        }
        const done = await prisma.setting.updateMany({ where: { key: KEY, value: row.value }, data: { value: next } });
        if (done.count === 1) return true;
      }
      return false;
    };
    const release = async (id) => {
      const row = await prisma.setting.findUnique({ where: { key: KEY } });
      if (!row) return;
      const map = JSON.parse(row.value || '{}'); delete map[id];
      await prisma.setting.update({ where: { key: KEY }, data: { value: JSON.stringify(map) } });
    };

    let sent = 0; let already = 0; let failed = 0;
    for (const m of users) {
      if (!(await claim(m.id))) { already += 1; continue; }
      try {
        const result = await EmailService.notifyMentorApology({ to: m.email });
        if (result && result.success === false) throw new Error(result.error || 'envoi refusé');
        sent += 1;
      } catch (error) {
        failed += 1;
        await release(m.id);
        logger.warn(`Lettre d'excuses non envoyée (${m.id}) : ${error.message}`);
      }
    }
    await AuditService.log({ userId: user.id, action: 'mentor.apology_sent', module: 'Mentorat', resource: 'Mentor', metadata: { sent, already, failed }, result: 'SUCCESS' }).catch(() => {});
    return { sent, already, failed };
  }

  /** Identifiants des mentors qui ont déjà reçu la lettre d'excuses (pour griser leur case côté Présidence). */
  static async apologySentMap() {
    const row = await prisma.setting.findUnique({ where: { key: 'mentors.apologySent' } });
    try { return row ? JSON.parse(row.value || '{}') : {}; } catch (_) { return {}; }
  }

  /**
   * Mentors acceptés qui ne sont pas encore dans la liste : leur rôle s'attribue au compte qui porte l'adresse e-mail de la
   * candidature, donc tant que ce compte n'existe pas (ou est inactif), ils n'apparaissent pas parmi les mentors.
   */
  static async listPendingMentors(user) {
    requirePresident(user);
    const rows = await prisma.mentorApplication.findMany({
      where: { status: 'ACCEPTED', roleGrantedAt: null },
      orderBy: { handledAt: 'desc' },
    });
    const emails = rows.map((r) => r.email);
    const accounts = emails.length
      ? await prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' } }, select: { email: true, isActive: true, isVerified: true } })
      : [];
    return rows.map((r) => {
      const account = accounts.find((a) => a.email.toLowerCase() === r.email.toLowerCase());
      return {
        id: r.id, fullName: r.fullName, email: r.email, phone: r.phone, profession: r.profession, organization: r.organization,
        domains: r.domains, acceptedAt: r.handledAt, invited: Boolean(r.invitationId),
        accountState: !account ? 'NONE' : (account.isActive ? 'ACTIVE' : 'UNCONFIRMED'),
      };
    });
  }

  /**
   * Fiche complète d'un mentor, réservée à la Présidence : identité et candidature, profil, activité (binômes, séances,
   * avis, formations, comptes rendus) et notes privées.
   */
  static async getMentorFile(user, mentorId) {
    requirePresident(user);
    if (!(await mentorUserIds()).includes(mentorId)) throw new NotFoundError('Mentor introuvable');
    const [mentor, application, mentorships, trainings, reports, note, roleRow] = await Promise.all([
      prisma.user.findUnique({ where: { id: mentorId }, select: { ...USER_SUMMARY, createdAt: true, lastLoginAt: true, mentorProfile: true } }),
      prisma.mentorApplication.findFirst({
        where: { userId: mentorId, status: 'ACCEPTED' },
        orderBy: { handledAt: 'desc' },
        include: { handledBy: { select: { firstName: true, lastName: true } }, invitation: { select: { createdAt: true } } },
      }),
      prisma.mentorship.findMany({
        where: { mentorId },
        orderBy: { startDate: 'desc' },
        include: {
          sessions: { select: { id: true, scheduledAt: true, status: true, menteeRating: true, menteeComment: true, feedbackAt: true }, orderBy: { scheduledAt: 'desc' } },
          concerns: { select: { status: true } },
        },
      }),
      prisma.formationTrainer.findMany({ where: { userId: mentorId }, include: { formation: { select: { id: true, title: true, startDate: true, status: true } } } }),
      prisma.mentorReport.findMany({ where: { authorId: mentorId }, orderBy: { updatedAt: 'desc' }, take: 8, select: { id: true, title: true, kind: true, status: true, submittedAt: true, updatedAt: true } }),
      prisma.mentorNote.findUnique({ where: { mentorId } }),
      prisma.userAdminRole.findFirst({ where: { userId: mentorId, role: { name: MENTOR_ROLE }, status: 'APPROVED' }, select: { reviewedAt: true, assignedAt: true } }),
    ]);
    if (!mentor) throw new NotFoundError('Mentor introuvable');

    const sessions = mentorships.flatMap((m) => m.sessions);
    const rated = sessions.filter((s) => s.menteeRating);
    const now = new Date();
    const reportCounts = await prisma.mentorReport.groupBy({ by: ['status'], where: { authorId: mentorId }, _count: true });
    const countOf = (status) => reportCounts.find((r) => r.status === status)?._count || 0;

    return {
      id: mentor.id,
      fullName: fullName(mentor),
      email: mentor.email,
      avatarUrl: mentor.avatarUrl,
      accountCreatedAt: mentor.createdAt,
      lastLoginAt: mentor.lastLoginAt,
      mentorSince: roleRow?.reviewedAt || roleRow?.assignedAt || null,
      profile: mentorProfileDto(mentor.mentorProfile),
      application: application ? {
        phone: application.phone, profession: application.profession, organization: application.organization, domains: application.domains,
        experience: application.experience, motivation: application.motivation, availability: application.availability, linkedinUrl: application.linkedinUrl,
        receivedAt: application.createdAt, acceptedAt: application.handledAt, acceptedBy: fullName(application.handledBy), invited: Boolean(application.invitationId),
      } : null,
      stats: {
        activePairs: mentorships.filter((m) => m.status === 'ACTIVE').length,
        totalPairs: mentorships.length,
        sessionsDone: sessions.filter((s) => s.status === 'DONE').length,
        sessionsPlanned: sessions.filter((s) => s.status === 'PLANNED' && s.scheduledAt >= now).length,
        averageRating: rated.length ? Math.round((rated.reduce((n, s) => n + s.menteeRating, 0) / rated.length) * 10) / 10 : null,
        ratingsCount: rated.length,
        formations: trainings.length,
        reportsSubmitted: countOf('SUBMITTED'), reportsValidated: countOf('VALIDATED'), reportsToFix: countOf('NEEDS_CHANGES'),
        openConcerns: mentorships.reduce((n, m) => n + m.concerns.filter((c) => c.status === 'OPEN').length, 0),
      },
      mentorships: mentorships.map((m) => {
        const done = m.sessions.filter((s) => s.status === 'DONE');
        return {
          id: m.id, menteeName: m.menteeName, status: m.status, startDate: m.startDate, endDate: m.endDate, goals: m.goals,
          sessionsDone: done.length, lastSessionAt: done[0]?.scheduledAt || null,
        };
      }),
      recentComments: rated.filter((s) => s.menteeComment).slice(0, 5).map((s) => ({ rating: s.menteeRating, comment: s.menteeComment, at: s.feedbackAt || s.scheduledAt })),
      formations: trainings.map((t) => ({ id: t.formation.id, title: t.formation.title, startDate: t.formation.startDate, status: t.formation.status })),
      reports: reports.map((r) => ({ id: r.id, title: r.title, kind: r.kind, status: r.status, at: r.submittedAt || r.updatedAt })),
      note: note ? { content: note.content, updatedAt: note.updatedAt } : null,
    };
  }

  static async saveMentorNote(user, mentorId, content, meta = {}) {
    requirePresident(user);
    if (!(await mentorUserIds()).includes(mentorId)) throw new NotFoundError('Mentor introuvable');
    const text = String(content || '').trim();
    if (text.length > 5000) throw new BadRequestError('Note trop longue (5000 caractères maximum)');
    if (!text) {
      await prisma.mentorNote.deleteMany({ where: { mentorId } });
      return { note: null };
    }
    const saved = await prisma.mentorNote.upsert({
      where: { mentorId }, update: { content: text, updatedById: user.id }, create: { mentorId, content: text, updatedById: user.id },
    });
    await AuditService.log({ userId: user.id, action: 'mentoring.note', module: 'mentoring', resource: 'MentorNote', resourceId: mentorId, ...meta });
    return { note: { content: saved.content, updatedAt: saved.updatedAt } };
  }

  static async searchMembers(user, q) {
    requirePresident(user);
    const query = String(q || '').trim();
    if (query.length < 2) return [];
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { not: 'VISITOR' },
        OR: [
          { firstName: { contains: query, mode: 'insensitive' } },
          { lastName: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
        ],
      },
      select: USER_SUMMARY,
      take: 10,
    });
    return users.map((u) => ({ id: u.id, fullName: fullName(u), email: u.email }));
  }

  static async createMentorship(user, data, meta = {}) {
    requirePresident(user);
    const mentorIds = await mentorUserIds();
    if (!mentorIds.includes(data.mentorId)) throw new BadRequestError('Ce compte n\'est pas mentor');

    let menteeName = (data.menteeName || '').trim();
    if (data.menteeId) {
      const mentee = await prisma.user.findUnique({ where: { id: data.menteeId }, select: USER_SUMMARY });
      if (!mentee) throw new NotFoundError('Mentoré introuvable');
      if (mentee.id === data.mentorId) throw new BadRequestError('Un mentor ne peut pas être son propre mentoré');
      const menteeAccount = await prisma.user.findUnique({ where: { id: mentee.id }, select: { role: true } });
      if (!isAdherent(menteeAccount)) throw new BadRequestError('Le mentorat est réservé aux adhérents : ce compte gratuit doit d\'abord adhérer au club');
      menteeName = menteeName || fullName(mentee);
    }
    if (!menteeName) throw new BadRequestError('Indiquez le mentoré');

    const mentorship = await prisma.mentorship.create({
      data: {
        mentorId: data.mentorId,
        menteeId: data.menteeId || null,
        menteeName,
        menteeContact: data.menteeContact || null,
        goals: data.goals || null,
        createdById: user.id,
      },
    });
    // Binôme formé à partir d'une demande d'accompagnement : la demande est close
    if (data.requestId) {
      await prisma.mentorRequest.updateMany({
        where: { id: data.requestId, status: 'PENDING' },
        data: { status: 'MATCHED', mentorshipId: mentorship.id, handledById: user.id, handledAt: new Date() },
      });
    }
    await AuditService.log({
      userId: user.id, action: 'mentoring.mentorship.create', module: 'mentoring', resource: 'Mentorship',
      resourceId: mentorship.id, metadata: { mentorId: data.mentorId, menteeName }, ...meta,
    });
    await notify([data.mentorId], {
      title: '🤝 Nouveau mentoré',
      message: `La Présidence vous confie l'accompagnement de ${menteeName}.`,
      url: '/mentor.html',
    });
    if (data.menteeId) {
      await notify([data.menteeId], {
        title: '🤝 Votre mentor vous attend',
        message: 'Un mentor du club vous a été attribué. Il va prendre contact avec vous : retrouvez-le dans « Mon espace ».',
        url: '/profile.html#profileMentorshipBox',
      });
    }
    return mentorship;
  }

  static async updateMentorship(user, id, data, meta = {}) {
    const mentorship = await prisma.mentorship.findUnique({ where: { id } });
    if (!mentorship) throw new NotFoundError('Binôme introuvable');
    const president = isPresident(user);
    if (!president && mentorship.mentorId !== user.id) throw new ForbiddenError('Ce binôme ne vous est pas confié');

    const update = {};
    if (data.goals !== undefined) update.goals = data.goals || null;
    if (data.menteeContact !== undefined) update.menteeContact = data.menteeContact || null;
    if (data.status !== undefined) {
      if (!president) throw new ForbiddenError('Seule la Présidence change le statut d\'un binôme');
      if (!MENTORSHIP_STATUSES.includes(data.status)) throw new BadRequestError('Statut invalide');
      update.status = data.status;
      update.endDate = data.status === 'ENDED' ? new Date() : null;
    }
    const updated = await prisma.mentorship.update({ where: { id }, data: update });
    await AuditService.log({
      userId: user.id, action: 'mentoring.mentorship.update', module: 'mentoring', resource: 'Mentorship',
      resourceId: id, metadata: update, ...meta,
    });
    return updated;
  }

  // ===== Profil du mentor =====

  static async getMyMentorProfile(user) {
    if (!isMentor(user)) throw new ForbiddenError('Réservé aux mentors du club');
    const profile = await prisma.mentorProfile.findUnique({ where: { userId: user.id } });
    if (profile) return { ...mentorProfileDto(profile), directoryDeclined: Boolean(profile.directoryDeclinedAt), complete: Boolean(profile.headline && profile.domains && profile.bio) };
    // Pas encore de profil : pré-rempli à partir de la candidature « Devenir mentor »
    const application = await prisma.mentorApplication.findFirst({
      where: { OR: [{ userId: user.id }, { email: { equals: user.email, mode: 'insensitive' } }], status: 'ACCEPTED' },
      orderBy: { createdAt: 'desc' },
    });
    return {
      headline: application?.profession || null,
      organization: application?.organization || null,
      domains: application?.domains || null,
      bio: null,
      experience: application?.experience || null,
      linkedinUrl: application?.linkedinUrl || null,
      city: null,
      languages: null,
      isPublic: false,
      complete: false,
      draft: true,
    };
  }

  static async updateMyMentorProfile(user, data) {
    if (!isMentor(user)) throw new ForbiddenError('Réservé aux mentors du club');
    const clean = Object.fromEntries(PROFILE_FIELDS.filter((k) => data[k] !== undefined).map((k) => [k, String(data[k] || '').trim() || null]));
    if (clean.linkedinUrl && !/^https?:\/\//.test(clean.linkedinUrl)) throw new BadRequestError('Le lien doit commencer par https://');
    if (typeof data.isPublic === 'boolean') {
      if (data.isPublic) {
        // On ne publie qu'un profil assez complet pour être utile à un jeune
        const current = await prisma.mentorProfile.findUnique({ where: { userId: user.id } });
        const merged = { ...(current || {}), ...clean };
        if (!(merged.headline && merged.domains && merged.bio)) {
          throw new BadRequestError('Complétez votre titre, vos domaines et votre présentation avant d\'apparaître dans l\'annuaire public');
        }
      }
      clean.isPublic = data.isPublic;
      // Un accord donné annule un refus antérieur
      if (data.isPublic) clean.directoryDeclinedAt = null;
    }
    if (typeof data.directoryDeclined === 'boolean') {
      // Un refus retire aussitôt le mentor de l'annuaire et arrête toute invitation
      clean.directoryDeclinedAt = data.directoryDeclined ? new Date() : null;
      if (data.directoryDeclined) clean.isPublic = false;
    }
    const profile = await prisma.mentorProfile.upsert({
      where: { userId: user.id },
      update: clean,
      create: { userId: user.id, ...clean },
    });
    return { ...mentorProfileDto(profile), directoryDeclined: Boolean(profile.directoryDeclinedAt), complete: Boolean(profile.headline && profile.domains && profile.bio) };
  }

  // ===== Indicateurs du mentorat (Présidence) =====

  static async presidentStats(mentorships, pendingRequests) {
    const now = Date.now();
    const since30 = new Date(now - 30 * 86400000);
    const active = mentorships.filter((m) => m.status === 'ACTIVE');
    const [done30, planned, rating, oldestRequest, openConcerns, latestReports] = await Promise.all([
      prisma.mentorSession.count({ where: { status: 'DONE', scheduledAt: { gte: since30 } } }),
      prisma.mentorSession.count({ where: { status: 'PLANNED', scheduledAt: { gte: new Date() } } }),
      prisma.mentorSession.aggregate({ where: { feedbackAt: { gte: new Date(now - 90 * 86400000) } }, _avg: { menteeRating: true }, _count: { menteeRating: true } }),
      prisma.mentorRequest.findFirst({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      prisma.mentorshipConcern.count({ where: { status: 'OPEN' } }),
      prisma.mentorReport.findMany({
        where: { kind: 'MENTORAT', status: { not: 'DRAFT' }, mentorshipId: { in: active.map((m) => m.id) } },
        select: { mentorshipId: true, content: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    // Dernière progression notée par le mentor pour chaque binôme actif
    const latest = {};
    latestReports.forEach((r) => { if (!latest[r.mentorshipId]) latest[r.mentorshipId] = r; });
    const toWatch = active
      .map((m) => ({ m, r: latest[m.id] }))
      .filter(({ r }) => ['En difficulté', 'À recadrer'].includes(r?.content?.progression))
      .map(({ m, r }) => ({ mentorshipId: m.id, menteeName: m.menteeName, mentor: fullName(m.mentor), progression: r.content.progression, at: r.createdAt }));
    // Binômes actifs sans séance faite ni prévue depuis 45 jours
    const quiet = await prisma.mentorship.count({
      where: {
        id: { in: active.map((m) => m.id) },
        startDate: { lt: new Date(now - 45 * 86400000) },
        sessions: { none: { OR: [{ status: 'PLANNED', scheduledAt: { gte: new Date() } }, { scheduledAt: { gte: new Date(now - 45 * 86400000) } }] } },
      },
    });
    return {
      activePairs: active.length,
      pausedPairs: mentorships.filter((m) => m.status === 'PAUSED').length,
      sessionsDone30: done30,
      sessionsPlanned: planned,
      averageRating: rating._count.menteeRating ? Math.round(rating._avg.menteeRating * 10) / 10 : null,
      ratingsCount: rating._count.menteeRating,
      pendingRequests,
      oldestRequestDays: oldestRequest ? Math.floor((now - new Date(oldestRequest.createdAt)) / 86400000) : null,
      openConcerns,
      quietPairs: quiet,
      toWatch,
    };
  }

  // ===== Avis du mentoré et signalement confidentiel =====

  static async submitSessionFeedback(user, id, { rating, comment }) {
    const session = await prisma.mentorSession.findUnique({ where: { id }, include: { mentorship: true } });
    if (!session || session.mentorship.menteeId !== user.id) throw new NotFoundError('Séance introuvable');
    if (session.feedbackAt) throw new BadRequestError('Vous avez déjà donné votre avis sur cette séance');
    if (session.status === 'CANCELLED') throw new BadRequestError('Cette séance a été annulée');
    if (session.status !== 'DONE' && session.scheduledAt > new Date()) throw new BadRequestError('La séance n\'a pas encore eu lieu');
    const note = Math.round(Number(rating));
    if (!(note >= 1 && note <= 5)) throw new BadRequestError('Choisissez une note de 1 à 5');
    const text = String(comment || '').trim().slice(0, 1500) || null;
    const updated = await prisma.mentorSession.update({
      where: { id },
      data: { menteeRating: note, menteeComment: text, feedbackAt: new Date(), ...(session.status === 'PLANNED' ? { status: 'DONE', visioStatus: 'CLOSED' } : {}) },
    });
    await notify([session.mentorship.mentorId], {
      title: '⭐ Avis de votre mentoré',
      message: `${session.mentorship.menteeName} a noté la séance ${'★'.repeat(note)}${'☆'.repeat(5 - note)}. Merci pour votre accompagnement !`,
      url: '/mentor.html',
    });
    // Séance mal vécue : la Présidence est alertée
    if (note <= 2) {
      await notify(await presidentIds(), {
        title: '⚠️ Séance de mentorat mal notée',
        message: `${session.mentorship.menteeName} : ${note}/5${text ? ` — ${text.slice(0, 140)}` : ''}`,
        url: '/mentor.html?tab=overview',
      });
    }
    return sessionDto(updated);
  }

  static async reportConcern(user, mentorshipId, message) {
    const mentorship = await prisma.mentorship.findUnique({ where: { id: mentorshipId } });
    if (!mentorship || mentorship.menteeId !== user.id) throw new NotFoundError('Accompagnement introuvable');
    const text = String(message || '').trim();
    if (text.length < 10) throw new BadRequestError('Expliquez la situation en quelques mots (10 caractères minimum)');
    const concern = await prisma.mentorshipConcern.create({ data: { mentorshipId, authorId: user.id, message: text.slice(0, 3000) } });
    await notify(await presidentIds(), {
      title: '🔒 Signalement confidentiel d\'un mentoré',
      message: `${mentorship.menteeName} a signalé une difficulté avec son accompagnement.`,
      url: '/mentor.html?tab=concerns',
    });
    return { id: concern.id, status: concern.status };
  }

  static async listConcerns(user) {
    requirePresident(user);
    const rows = await prisma.mentorshipConcern.findMany({
      include: { mentorship: { include: { mentor: { select: USER_SUMMARY } } }, author: { select: USER_SUMMARY } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 200,
    });
    return rows.map((c) => ({
      id: c.id, status: c.status, message: c.message, resolution: c.resolution, createdAt: c.createdAt, resolvedAt: c.resolvedAt,
      mentee: { id: c.author.id, fullName: fullName(c.author), email: c.author.email },
      mentor: fullName(c.mentorship.mentor), mentorshipId: c.mentorshipId, mentorshipStatus: c.mentorship.status,
    }));
  }

  static async resolveConcern(user, id, resolution, meta = {}) {
    requirePresident(user);
    const concern = await prisma.mentorshipConcern.findUnique({ where: { id } });
    if (!concern) throw new NotFoundError('Signalement introuvable');
    if (concern.status !== 'OPEN') throw new BadRequestError('Ce signalement est déjà traité');
    const note = String(resolution || '').trim();
    if (note.length < 5) throw new BadRequestError('Notez ce qui a été fait');
    const updated = await prisma.mentorshipConcern.update({ where: { id }, data: { status: 'RESOLVED', resolution: note, resolvedAt: new Date() } });
    await AuditService.log({ userId: user.id, action: 'mentoring.concern.resolve', module: 'mentoring', resource: 'MentorshipConcern', resourceId: id, ...meta });
    await notify([concern.authorId], {
      title: '🔒 Votre signalement a été traité',
      message: 'La Présidence du club a pris en compte votre signalement. N\'hésite pas à revenir vers elle si besoin.',
      url: '/profile.html#profileMentorshipBox',
    });
    return updated;
  }

  // ===== Côté mentoré : mon mentor, ma demande d'accompagnement =====

  static async getMyMentoring(user) {
    const [mentorships, request] = await Promise.all([
      prisma.mentorship.findMany({
        where: { menteeId: user.id, status: { in: ['ACTIVE', 'PAUSED'] } },
        include: {
          mentor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, mentorProfile: true } },
          // Seule la date de la prochaine séance sort des comptes rendus (confidentiels)
          reports: { where: { kind: 'MENTORAT', status: { not: 'DRAFT' } }, select: { content: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
          sessions: { where: { status: 'PLANNED', scheduledAt: { gte: new Date(Date.now() - 3 * 3600000) } }, orderBy: { scheduledAt: 'asc' }, take: 5 },
          objectives: { select: { status: true } },
        },
        orderBy: { startDate: 'desc' },
      }),
      prisma.mentorRequest.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } }),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    // Séances passées des 30 derniers jours sans avis du mentoré
    const toReview = mentorships.length ? await prisma.mentorSession.findMany({
      where: {
        mentorshipId: { in: mentorships.map((m) => m.id) },
        feedbackAt: null,
        scheduledAt: { gte: new Date(Date.now() - 30 * 86400000) },
        OR: [{ status: 'DONE' }, { status: 'PLANNED', scheduledAt: { lt: new Date(Date.now() - 3600000) } }],
      },
      orderBy: { scheduledAt: 'desc' },
      take: 5,
    }) : [];
    return {
      canRequest: isAdherent(user) && !mentorships.length && request?.status !== 'PENDING',
      isAdherent: isAdherent(user),
      formats: REQUEST_FORMATS,
      mentorships: mentorships.map((m) => {
        const next = m.reports[0]?.content?.prochaineSeance;
        return {
          id: m.id,
          status: m.status,
          goals: m.goals,
          objectives: goalsSummary(m.objectives),
          startDate: m.startDate,
          mentor: { id: m.mentor.id, fullName: fullName(m.mentor), avatarUrl: m.mentor.avatarUrl, profile: mentorProfileDto(m.mentor.mentorProfile) },
          nextSession: typeof next === 'string' && next >= today ? next : null,
          upcomingSessions: m.sessions.filter((x) => x.scheduledAt > new Date(Date.now() - 3600000)).map(sessionDto),
          toReview: toReview.filter((x) => x.mentorshipId === m.id).map(sessionDto),
          lastSessionAt: m.reports[0]?.createdAt || null,
        };
      }),
      request: request ? {
        id: request.id, status: request.status, goals: request.goals, domain: request.domain, format: request.format,
        availability: request.availability, response: request.response, createdAt: request.createdAt,
      } : null,
    };
  }

  static async requestMentor(user, data) {
    if (!isAdherent(user)) throw new ForbiddenError('Le mentorat est réservé aux adhérents du club : demande d\'abord votre adhésion depuis « Mon espace ».');
    const [pending, active] = await Promise.all([
      prisma.mentorRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } }),
      prisma.mentorship.findFirst({ where: { menteeId: user.id, status: { in: ['ACTIVE', 'PAUSED'] } } }),
    ]);
    if (active) throw new BadRequestError('Vous avez déjà un mentor du club.');
    if (pending) throw new BadRequestError('Votre demande est déjà en cours d\'examen par la Présidence.');
    const goals = String(data.goals || '').trim();
    if (goals.length < 10) throw new BadRequestError('Expliquez en quelques mots ce que vous attendez de l\'accompagnement (10 caractères minimum).');
    const request = await prisma.mentorRequest.create({
      data: {
        userId: user.id,
        goals,
        domain: data.domain?.trim() || null,
        format: REQUEST_FORMATS.includes(data.format) ? data.format : null,
        availability: data.availability?.trim() || null,
      },
    });
    await notify(await presidentIds(), {
      title: '🙋 Nouvelle demande de mentor',
      message: `${fullName(user)} souhaite être accompagné(e)${request.domain ? ` (${request.domain})` : ''}.`,
      url: '/mentor.html?tab=requests',
    });
    return request;
  }

  static async cancelMentorRequest(user, id) {
    const request = await prisma.mentorRequest.findUnique({ where: { id } });
    if (!request || request.userId !== user.id) throw new NotFoundError('Demande introuvable');
    if (request.status !== 'PENDING') throw new BadRequestError('Cette demande a déjà été traitée');
    return prisma.mentorRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
  }

  static async listMentorRequests(user) {
    requirePresident(user);
    const requests = await prisma.mentorRequest.findMany({
      where: { status: { in: ['PENDING', 'MATCHED', 'DECLINED'] } },
      include: { user: { select: USER_SUMMARY }, handledBy: { select: USER_SUMMARY } },
      orderBy: [{ status: 'desc' }, { createdAt: 'asc' }],
      take: 200,
    });
    return requests
      .sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1))
      .map((r) => ({
        id: r.id, status: r.status, goals: r.goals, domain: r.domain, format: r.format, availability: r.availability,
        response: r.response, createdAt: r.createdAt, handledAt: r.handledAt, handledBy: fullName(r.handledBy),
        user: { id: r.user.id, fullName: fullName(r.user), email: r.user.email, avatarUrl: r.user.avatarUrl },
      }));
  }

  static async declineMentorRequest(user, id, response, meta = {}) {
    requirePresident(user);
    const request = await prisma.mentorRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundError('Demande introuvable');
    if (request.status !== 'PENDING') throw new BadRequestError('Cette demande a déjà été traitée');
    const note = String(response || '').trim();
    if (note.length < 5) throw new BadRequestError('Expliquez votre réponse à l\'adhérent');
    const updated = await prisma.mentorRequest.update({
      where: { id }, data: { status: 'DECLINED', response: note, handledById: user.id, handledAt: new Date() },
    });
    await AuditService.log({
      userId: user.id, action: 'mentoring.request.decline', module: 'mentoring', resource: 'MentorRequest', resourceId: id, ...meta,
    });
    await notify([request.userId], {
      title: 'Votre demande de mentor',
      message: note.slice(0, 180),
      url: '/profile.html#profileMentorshipBox',
    });
    return updated;
  }

  // ===== Séances planifiées d'un binôme =====

  static async createSession(user, mentorshipId, data, meta = {}) {
    const mentorship = await prisma.mentorship.findUnique({ where: { id: mentorshipId } });
    if (!mentorship) throw new NotFoundError('Binôme introuvable');
    if (mentorship.mentorId !== user.id && !isPresident(user)) throw new ForbiddenError('Ce binôme ne vous est pas confié');
    if (mentorship.status === 'ENDED') throw new BadRequestError('Cet accompagnement est terminé');
    const when = new Date(data.scheduledAt);
    if (Number.isNaN(when.getTime())) throw new BadRequestError('Date de séance invalide');
    if (when < new Date(Date.now() - 3600000)) throw new BadRequestError('La séance doit être dans le futur');
    if (!SESSION_FORMATS.includes(data.format)) throw new BadRequestError('Format de séance inconnu');
    const session = await prisma.mentorSession.create({
      data: {
        mentorshipId,
        scheduledAt: when,
        durationMinutes: Math.min(Math.max(Number(data.durationMinutes) || 60, 15), 240),
        format: data.format,
        place: data.place?.trim() || null,
        topic: data.topic?.trim() || null,
        createdById: user.id,
      },
    });
    await AuditService.log({
      userId: user.id, action: 'mentoring.session.create', module: 'mentoring', resource: 'MentorSession', resourceId: session.id, ...meta,
    });
    if (mentorship.menteeId) {
      await notify([mentorship.menteeId], {
        title: '📅 Séance de mentorat planifiée',
        message: `${frDateTime(when)} · ${session.format}${session.topic ? ` · ${session.topic}` : ''}`,
        url: '/profile.html#profileMentorshipBox',
      });
    }
    return sessionDto(session);
  }

  static async updateSession(user, id, data, meta = {}) {
    const { session, isHost } = await sessionWithAccess(user, id);
    if (!isHost) throw new ForbiddenError('Seul le mentor modifie la séance');
    const update = {};
    if (data.scheduledAt !== undefined) {
      const when = new Date(data.scheduledAt);
      if (Number.isNaN(when.getTime())) throw new BadRequestError('Date de séance invalide');
      update.scheduledAt = when;
      update.reminderSentAt = null;
    }
    if (data.durationMinutes !== undefined) update.durationMinutes = Math.min(Math.max(Number(data.durationMinutes) || 60, 15), 240);
    if (data.format !== undefined) {
      if (!SESSION_FORMATS.includes(data.format)) throw new BadRequestError('Format de séance inconnu');
      update.format = data.format;
    }
    if (data.place !== undefined) update.place = data.place?.trim() || null;
    if (data.topic !== undefined) update.topic = data.topic?.trim() || null;
    if (data.status !== undefined) {
      if (!SESSION_STATUSES.includes(data.status)) throw new BadRequestError('Statut invalide');
      update.status = data.status;
      if (data.status !== 'PLANNED') update.visioStatus = 'CLOSED';
    }
    const updated = await prisma.mentorSession.update({ where: { id }, data: update });
    await AuditService.log({
      userId: user.id, action: 'mentoring.session.update', module: 'mentoring', resource: 'MentorSession', resourceId: id, metadata: update, ...meta,
    });
    const menteeId = session.mentorship.menteeId;
    if (menteeId && (update.status === 'CANCELLED' || update.scheduledAt)) {
      await notify([menteeId], update.status === 'CANCELLED'
        ? { title: '❌ Séance annulée', message: `La séance du ${frDateTime(session.scheduledAt)} est annulée. Votre mentor vous proposera une nouvelle date.`, url: '/profile.html#profileMentorshipBox' }
        : { title: '📅 Séance déplacée', message: `Nouvelle date : ${frDateTime(updated.scheduledAt)}.`, url: '/profile.html#profileMentorshipBox' });
    }
    return sessionDto(updated);
  }

  // Salle visio d'une séance : même fonctionnement que celle des formations (page visio.html?seance=…)
  static async getSessionVisio(user, id) {
    const { session, isHost } = await sessionWithAccess(user, id);
    const live = session.visioStatus === 'LIVE' && Boolean(session.visioRoomId) && session.status === 'PLANNED';
    const jaas = JaasService.isConfigured();
    const m = session.mentorship;
    return {
      formationId: session.id,
      slug: null,
      title: `Séance de mentorat · ${fullName(m.mentor)} & ${m.menteeName}`,
      objectives: [session.topic, m.goals].filter(Boolean).join('\n\n') || null,
      duration: `${session.durationMinutes} min`,
      location: 'Visio du club',
      syllabus: [],
      startDate: session.scheduledAt,
      visioEnabled: true,
      visioStatus: live ? 'LIVE' : 'INACTIVE',
      visioScheduledAt: session.scheduledAt,
      roomId: live ? session.visioRoomId : null,
      provider: jaas ? 'jaas' : 'jitsi',
      meetingUrl: live && !jaas ? `https://${VISIO_DOMAIN}/${session.visioRoomId}` : null,
      isModerator: isHost,
      domain: jaas ? JaasService.DOMAIN : VISIO_DOMAIN,
      maxDurationMinutes: jaas ? null : 95,
      userName: user ? fullName(user) : null,
      kind: 'seance',
    };
  }

  static async setSessionVisio(user, id, open) {
    const { session, isHost } = await sessionWithAccess(user, id);
    if (!isHost) throw new ForbiddenError('Seul le mentor ouvre la salle');
    if (open && session.status !== 'PLANNED') throw new BadRequestError('Cette séance n\'est plus prévue');
    const roomId = open ? (session.visioStatus === 'LIVE' && session.visioRoomId ? session.visioRoomId : `lmdt-mentorat-${crypto.randomBytes(8).toString('hex')}`) : session.visioRoomId;
    await prisma.mentorSession.update({ where: { id }, data: { visioStatus: open ? 'LIVE' : 'CLOSED', visioRoomId: roomId } });
    if (open && session.mentorship.menteeId) {
      await notify([session.mentorship.menteeId], {
        title: '🟢 Votre mentor vous attend en visio',
        message: 'La salle de votre séance de mentorat est ouverte.',
        url: `/visio.html?seance=${id}`,
      });
    }
    return MentoringService.getSessionVisio(user, id);
  }

  static async joinSessionVisio(user, id, name) {
    if (!JaasService.isConfigured()) throw new BadRequestError('La visio intégrée n\'est pas activée : utilisez le lien de la réunion.');
    const { session, isHost } = await sessionWithAccess(user, id);
    if (session.visioStatus !== 'LIVE' || !session.visioRoomId) throw new BadRequestError('La salle n\'est pas encore ouverte.');
    const displayName = String(name || '').replace(/[<>]/g, '').trim().slice(0, 60) || fullName(user) || 'Participant';
    return {
      ...JaasService.publicInfo(session.visioRoomId),
      jwt: JaasService.createToken({ room: session.visioRoomId, user, name: displayName, moderator: isHost }),
      displayName,
      isModerator: isHost,
    };
  }

  /**
   * Rappel la veille (entre 1 h et 26 h avant) : notification au mentor et au mentoré, e-mail au mentoré.
   * Déclenché par le passage horaire de la veille du site ; un seul rappel par séance.
   */
  static async sendSessionReminders(now = new Date(), { maxEmails = 20 } = {}) {
    const sessions = await prisma.mentorSession.findMany({
      where: { status: 'PLANNED', reminderSentAt: null, scheduledAt: { gte: new Date(now.getTime() + 3600000), lte: new Date(now.getTime() + 26 * 3600000) } },
      include: { mentorship: { include: { mentor: { select: USER_SUMMARY }, mentee: { select: USER_SUMMARY } } } },
      orderBy: { scheduledAt: 'asc' },
      take: 50,
    });
    let emails = 0;
    for (const session of sessions) {
      const m = session.mentorship;
      const when = frDateTime(session.scheduledAt);
      const where = session.format === 'Visio du club' ? 'en visio sur le site' : `${session.format}${session.place ? ` (${session.place})` : ''}`;
      await notify([m.mentorId], {
        title: '⏰ Séance de mentorat demain',
        message: `Avec ${m.menteeName} · ${when} · ${where}`,
        url: '/mentor.html',
      });
      if (m.menteeId) {
        await notify([m.menteeId], {
          title: '⏰ Votre séance de mentorat approche',
          message: `Avec ${fullName(m.mentor)} · ${when} · ${where}`,
          url: '/profile.html#profileMentorshipBox',
        });
        if (m.mentee?.email && emails < maxEmails) {
          const result = await EmailService.notifyMentorSessionReminder({
            to: m.mentee.email,
            firstName: m.mentee.firstName,
            mentorName: fullName(m.mentor),
            when,
            where,
            topic: session.topic,
            url: session.format === 'Visio du club' ? `${siteBase()}/visio.html?seance=${session.id}` : `${siteBase()}/profile.html#profileMentorshipBox`,
          }).catch(() => null);
          if (result?.success) emails += 1;
        }
      }
      await prisma.mentorSession.update({ where: { id: session.id }, data: { reminderSentAt: new Date() } });
    }
    return { due: sessions.length, emails };
  }

  // ===== Formations animées =====

  static async setTrainer(user, formationId, trainerId, assign, meta = {}) {
    requirePresident(user);
    const formation = await prisma.formation.findUnique({ where: { id: formationId }, select: { id: true, title: true, slug: true } });
    if (!formation) throw new NotFoundError('Formation introuvable');
    if (assign) {
      if (!(await mentorUserIds()).includes(trainerId)) throw new BadRequestError('Ce compte n\'est pas mentor');
      await prisma.formationTrainer.upsert({
        where: { formationId_userId: { formationId, userId: trainerId } },
        update: {},
        create: { formationId, userId: trainerId },
      });
      await notify([trainerId], {
        title: '🎓 Formation à animer',
        message: `La Présidence vous confie l'animation de « ${formation.title} ».`,
        url: '/mentor.html',
      });
    } else {
      await prisma.formationTrainer.deleteMany({ where: { formationId, userId: trainerId } });
    }
    await AuditService.log({
      userId: user.id, action: assign ? 'mentoring.trainer.assign' : 'mentoring.trainer.remove', module: 'mentoring',
      resource: 'Formation', resourceId: formationId, metadata: { trainerId, title: formation.title }, ...meta,
    });
  }

  static async getRegistrations(user, formationId) {
    await assertTrainer(user, formationId);
    return FormationService.getRegistrations(formationId, { pageSize: 500 });
  }

  static async updateRegistrationStatus(user, registrationId, status) {
    if (!REGISTRATION_STATUSES.includes(status)) throw new BadRequestError('Statut invalide');
    const registration = await prisma.formationRegistration.findUnique({ where: { id: registrationId }, select: { formationId: true } });
    if (!registration) throw new NotFoundError('Inscription introuvable');
    await assertTrainer(user, registration.formationId);
    return FormationService.updateRegistrationStatus(registrationId, status);
  }

  static async updateSchedule(user, formationId, data, meta = {}) {
    await assertTrainer(user, formationId);
    const update = {};
    ['startDate', 'endDate'].forEach((key) => {
      if (data[key] === undefined) return;
      const date = data[key] ? new Date(data[key]) : null;
      if (date && Number.isNaN(date.getTime())) throw new BadRequestError('Date invalide');
      update[key] = date;
    });
    if (data.location !== undefined) update.location = data.location || null;
    if (update.startDate && update.endDate && update.endDate < update.startDate) {
      throw new BadRequestError('La date de fin précède la date de début');
    }
    const formation = await prisma.formation.update({ where: { id: formationId }, data: update });
    await AuditService.log({
      userId: user.id, action: 'mentoring.formation.schedule', module: 'mentoring', resource: 'Formation',
      resourceId: formationId, metadata: update, ...meta,
    });
    return formation;
  }

  static async startVisio(user, formationId, scheduledAt) {
    await assertTrainer(user, formationId);
    return FormationService.startVisioSession(formationId, { user, scheduledAt });
  }

  static async stopVisio(user, formationId) {
    await assertTrainer(user, formationId);
    return FormationService.stopVisioSession(formationId);
  }

  // ===== Comptes rendus =====

  static async listReports(user, { scope, status } = {}) {
    requireMentorOrPresident(user);
    const where = { AND: [] };
    // Confidentialité : l'auteur et la Présidence seulement ; les brouillons restent à leur auteur
    if (isPresident(user)) where.AND.push({ OR: [{ authorId: user.id }, { status: { not: 'DRAFT' } }] });
    else where.AND.push({ authorId: user.id });
    if (scope === 'mine') where.AND.push({ authorId: user.id });
    if (scope === 'review') where.AND.push({ status: 'SUBMITTED', authorId: { not: user.id } });
    if (status) where.AND.push({ status });
    const reports = await prisma.mentorReport.findMany({ where, include: REPORT_INCLUDE, orderBy: { updatedAt: 'desc' }, take: 200 });
    return reports.map((r) => reportDto(r, user));
  }

  static async getReport(user, id) {
    requireMentorOrPresident(user);
    const report = await prisma.mentorReport.findUnique({ where: { id }, include: REPORT_INCLUDE });
    const readable = report && (report.authorId === user.id || (isPresident(user) && report.status !== 'DRAFT'));
    if (!readable) throw new NotFoundError('Compte rendu introuvable');
    return reportDto(report, user);
  }

  static async createReport(user, data) {
    if (!isMentor(user)) throw new ForbiddenError('Seuls les mentors rédigent des comptes rendus');
    const template = MENTOR_TEMPLATES[data.kind];
    if (!template) throw new BadRequestError('Type de compte rendu inconnu');

    let subject;
    if (data.kind === 'MENTORAT') {
      const mentorship = await prisma.mentorship.findUnique({ where: { id: data.mentorshipId || '' } });
      if (!mentorship || mentorship.mentorId !== user.id) throw new ForbiddenError('Ce binôme ne vous est pas confié');
      subject = mentorship.menteeName;
    } else {
      if (!data.formationId) throw new BadRequestError('Indiquez la formation');
      await assertTrainer(user, data.formationId);
      const formation = await prisma.formation.findUnique({ where: { id: data.formationId }, select: { title: true } });
      subject = formation.title;
    }

    const report = await prisma.mentorReport.create({
      data: {
        authorId: user.id,
        kind: data.kind,
        mentorshipId: data.kind === 'MENTORAT' ? data.mentorshipId : null,
        formationId: data.kind === 'SESSION_FORMATION' ? data.formationId : null,
        title: (data.title || '').trim() || `${template.label} — ${subject}`,
        content: sanitizeContent(template, data.content),
        attachments: data.attachments || [],
      },
      include: REPORT_INCLUDE,
    });
    return reportDto(report, user);
  }

  static async updateReport(user, id, data) {
    const existing = await prisma.mentorReport.findUnique({ where: { id } });
    if (!existing || existing.authorId !== user.id) throw new NotFoundError('Compte rendu introuvable');
    if (!EDITABLE.includes(existing.status)) throw new BadRequestError('Un compte rendu soumis ou validé ne peut plus être modifié');
    const update = {};
    if (data.title !== undefined) update.title = data.title.trim() || existing.title;
    if (data.content !== undefined) update.content = sanitizeContent(MENTOR_TEMPLATES[existing.kind], data.content);
    if (data.attachments !== undefined) update.attachments = data.attachments;
    const report = await prisma.mentorReport.update({ where: { id }, data: update, include: REPORT_INCLUDE });
    return reportDto(report, user);
  }

  static async deleteReport(user, id, meta = {}) {
    const report = await prisma.mentorReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundError('Compte rendu introuvable');
    const authorDraft = report.authorId === user.id && report.status === 'DRAFT';
    if (!authorDraft && !(isPresident(user) && report.status !== 'DRAFT')) {
      throw new ForbiddenError('Seuls les brouillons peuvent être supprimés par leur auteur');
    }
    await prisma.mentorReport.delete({ where: { id } });
    await AuditService.log({
      userId: user.id, action: 'mentoring.report.delete', module: 'mentoring', resource: 'MentorReport',
      resourceId: id, metadata: { title: report.title }, ...meta,
    });
  }

  static async submitReport(user, id, meta = {}) {
    const existing = await prisma.mentorReport.findUnique({ where: { id } });
    if (!existing || existing.authorId !== user.id) throw new NotFoundError('Compte rendu introuvable');
    if (!EDITABLE.includes(existing.status)) throw new BadRequestError('Ce compte rendu a déjà été soumis');
    const missing = missingRequired(MENTOR_TEMPLATES[existing.kind], existing.content || {});
    if (missing.length) throw new BadRequestError(`Sections obligatoires à compléter : ${missing.join(', ')}`);

    const report = await prisma.mentorReport.update({
      where: { id },
      data: {
        status: 'SUBMITTED',
        submittedAt: new Date(),
        history: [...(existing.history || []), historyEntry(user, 'SUBMITTED')],
      },
      include: REPORT_INCLUDE,
    });
    await AuditService.log({
      userId: user.id, action: 'mentoring.report.submit', module: 'mentoring', resource: 'MentorReport',
      resourceId: id, metadata: { title: report.title }, ...meta,
    });
    await notify((await presidentIds()).filter((pid) => pid !== user.id), {
      title: `📝 Compte rendu de ${fullName(report.author)}`,
      message: `« ${report.title} » attend votre validation.`,
      url: '/mentor.html?report=' + report.id,
    });
    return reportDto(report, user);
  }

  static async reviewReport(user, id, { decision, comment }, meta = {}) {
    requirePresident(user);
    const existing = await prisma.mentorReport.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError('Compte rendu introuvable');
    if (existing.status !== 'SUBMITTED') throw new BadRequestError('Seul un compte rendu soumis peut être examiné');
    const note = (comment || '').trim();
    if (decision === 'NEEDS_CHANGES' && !note) throw new BadRequestError('Expliquez les corrections attendues');

    const report = await prisma.mentorReport.update({
      where: { id },
      data: {
        status: decision,
        reviewedAt: new Date(),
        reviewedById: user.id,
        reviewComment: note || null,
        history: [...(existing.history || []), historyEntry(user, decision, note || null)],
      },
      include: REPORT_INCLUDE,
    });
    await AuditService.log({
      userId: user.id, action: `mentoring.report.${decision === 'VALIDATED' ? 'validate' : 'request_changes'}`,
      module: 'mentoring', resource: 'MentorReport', resourceId: id, metadata: { title: report.title }, ...meta,
    });
    await notify([report.authorId], decision === 'VALIDATED'
      ? { title: '✅ Compte rendu validé', message: `« ${report.title} » a été validé par la Présidence.`, url: `/mentor.html?report=${id}` }
      : { title: '✏️ Corrections demandées', message: `« ${report.title} » : ${note.slice(0, 180)}`, url: `/mentor.html?report=${id}` });
    return reportDto(report, user);
  }

  // ===== Messagerie mentor ↔ Présidence =====

  /** Fils de discussion (Présidence) : un par mentor, avec le dernier message et les non-lus. */
  static async listThreads(user) {
    requirePresident(user);
    const ids = await mentorUserIds();
    const [users, last, unread] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: ids } }, select: USER_SUMMARY }),
      prisma.staffMessage.findMany({ where: { threadUserId: { in: ids } }, orderBy: { createdAt: 'desc' }, distinct: ['threadUserId'] }),
      prisma.staffMessage.groupBy({ by: ['threadUserId'], where: { threadUserId: { in: ids }, readAt: null, authorId: { not: user.id } }, _count: true }),
    ]);
    return users.map((u) => {
      const lastMessage = last.find((m) => m.threadUserId === u.id);
      return {
        threadUserId: u.id,
        fullName: fullName(u),
        lastMessage: lastMessage ? { body: lastMessage.body.slice(0, 140), createdAt: lastMessage.createdAt } : null,
        unread: unread.find((g) => g.threadUserId === u.id)?._count || 0,
      };
    }).sort((a, b) => new Date(b.lastMessage?.createdAt || 0) - new Date(a.lastMessage?.createdAt || 0));
  }

  static resolveThread(user, threadUserId) {
    if (isPresident(user)) {
      if (!threadUserId) throw new BadRequestError('Indiquez le fil de discussion');
      return threadUserId;
    }
    if (!isMentor(user)) throw new ForbiddenError('Messagerie réservée aux mentors et à la Présidence');
    return user.id;
  }

  static async getMessages(user, threadUserId) {
    const thread = MentoringService.resolveThread(user, threadUserId);
    const messages = await prisma.staffMessage.findMany({
      where: { threadUserId: thread },
      include: { author: { select: USER_SUMMARY } },
      orderBy: { createdAt: 'asc' },
      take: 300,
    });
    // Lecture : les messages reçus passent à « lu »
    await prisma.staffMessage.updateMany({ where: { threadUserId: thread, authorId: { not: user.id }, readAt: null }, data: { readAt: new Date() } });
    return messages.map((m) => ({
      id: m.id,
      body: m.body,
      createdAt: m.createdAt,
      readAt: m.readAt,
      mine: m.authorId === user.id,
      author: { id: m.author.id, fullName: fullName(m.author), avatarUrl: m.author.avatarUrl },
    }));
  }

  static async sendMessage(user, { threadUserId, body }) {
    const thread = MentoringService.resolveThread(user, threadUserId);
    if (isPresident(user) && !(await mentorUserIds()).includes(thread)) throw new BadRequestError('Ce compte n\'est pas mentor');
    const text = String(body || '').trim();
    if (!text) throw new BadRequestError('Message vide');
    const message = await prisma.staffMessage.create({ data: { threadUserId: thread, authorId: user.id, body: text.slice(0, 4000) } });

    const recipients = isPresident(user) ? [thread] : (await presidentIds()).filter((id) => id !== user.id);
    await notify(recipients, {
      title: `💬 Message de ${fullName(user)}`,
      message: text.slice(0, 160),
      url: isPresident(user) ? '/mentor.html#messages' : `/mentor.html?thread=${thread}#messages`,
    });
    return { id: message.id, body: message.body, createdAt: message.createdAt, mine: true };
  }
}

MentoringService.MENTOR_ROLE = MENTOR_ROLE;
module.exports = MentoringService;
