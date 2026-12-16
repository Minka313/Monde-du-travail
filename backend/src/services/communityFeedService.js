const prisma = require('../config/database');
const logger = require('../utils/logger');

/**
 * Fil d'activité de la Communauté : un seul endroit pour voir ce qui se passe (questions, actualités, rencontres, groupes, annonces).
 * - Visiteur ou compte gratuit : uniquement le public (questions du forum, actualités). Aucun nom de personne n'est exposé.
 * - Adhérent : en plus, les rencontres à venir, les groupes ouverts et les dernières annonces du bureau.
 */
const isAdherent = (user) => Boolean(user) && user.role !== 'VISITOR';
const clip = (text, n) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

async function safely(label, promise, fallback) {
  try { return await promise; } catch (error) { logger.warn(`[Fil communauté] ${label} indisponible : ${error.message}`); return fallback; }
}

/**
 * Badges de la communauté : calculés à la volée à partir de l'activité réelle (rien n'est stocké ni inventé).
 * Ils sont privés : seule la personne concernée les voit. Chaque badge non obtenu indique comment l'obtenir.
 */
const BADGES = [
  { id: 'member', icon: '🎓', label: 'Membre du club', hint: 'Rejoignez le club depuis « Mon espace » pour accéder à tous les salons, aux rencontres et au mentorat.', url: 'profile.html#accueil', test: (f) => f.adherent },
  { id: 'first-question', icon: '🌱', label: 'Première question', hint: 'Posez votre première question : la communauté vous répond.', url: 'forum-create.html', test: (f) => f.questions >= 1 },
  { id: 'first-help', icon: '🙌', label: 'Premier coup de main', hint: 'Répondez à la question de quelqu\'un.', url: 'forum.html?status=unanswered', test: (f) => f.helps >= 1 },
  { id: 'recognized', icon: '✅', label: 'Réponse reconnue', hint: 'Une de vos réponses validée par un mentor ou choisie comme solution.', url: 'forum.html?status=unanswered', public: true, test: (f) => f.recognized >= 1 },
  { id: 'solidarity', icon: '🤝', label: 'Esprit d\'entraide', hint: 'Répondez à 5 questions pour l\'obtenir.', url: 'forum.html?status=unanswered', public: true, test: (f) => f.helps >= 5, progress: (f) => `${Math.min(f.helps, 5)}/5` },
  { id: 'group', icon: '👥', label: 'En groupe', hint: 'Rejoignez un groupe de votre domaine.', url: 'salon.html', test: (f) => f.groups >= 1 },
  { id: 'mentor', icon: '🧑‍🏫', label: 'Mentor du club', hint: 'Vous voulez transmettre ? Devenez mentor du club.', url: 'devenir-mentor.html', test: (f) => f.mentor },
];

async function badgeFacts(user, member) {
  const [questions, helpRows, recognized, groups, mentorRole] = await Promise.all([
    prisma.topic.count({ where: { authorId: user.id } }),
    // Réponses données à d'autres : répondre à sa propre question ne compte pas
    prisma.reply.count({ where: { authorId: user.id, topic: { authorId: { not: user.id } } } }),
    prisma.reply.count({ where: { authorId: user.id, OR: [{ endorsedAt: { not: null } }, { isSolution: true }] } }),
    prisma.chatMember.count({ where: { userId: user.id, status: 'ACTIVE', channel: { visibility: { not: 'OPEN' }, isArchived: false } } }),
    prisma.userAdminRole.count({ where: { userId: user.id, isActive: true, status: 'APPROVED', role: { name: 'MENTOR_EXPERT' }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }),
  ]);
  return { adherent: member, questions, helps: helpRows, recognized, groups, mentor: mentorRole > 0 };
}

function buildBadges(facts) {
  return BADGES.map((b) => {
    const earned = Boolean(b.test(facts));
    return { id: b.id, icon: b.icon, label: b.label, public: Boolean(b.public), earned, hint: earned ? null : b.hint, progress: !earned && b.progress ? b.progress(facts) : null, url: earned ? null : b.url };
  }).sort((a, b) => Number(b.earned) - Number(a.earned));
}

/**
 * Badges d'entraide affichés à côté des réponses du forum (Réponse reconnue, Esprit d'entraide).
 * Seuls ceux qui récompensent une contribution sont publics ; les autres restent privés.
 * Une requête groupée pour tous les auteurs d'une page, jamais une par auteur.
 */
async function publicBadgesFor(authorIds) {
  const ids = [...new Set((authorIds || []).filter(Boolean))];
  const out = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rows = await prisma.$queryRaw`
    SELECT r."authorId" AS id,
           COUNT(*) FILTER (WHERE t."authorId" <> r."authorId")::int AS helps,
           COUNT(*) FILTER (WHERE r."endorsedAt" IS NOT NULL OR r."isSolution")::int AS recognized
    FROM replies r JOIN topics t ON t.id = r."topicId"
    WHERE r."authorId" = ANY(${ids})
    GROUP BY r."authorId"`;
  rows.forEach((row) => {
    const facts = { adherent: false, questions: 0, helps: row.helps, recognized: row.recognized, groups: 0, mentor: false };
    out.set(row.id, BADGES.filter((b) => b.public && b.test(facts)).map((b) => ({ id: b.id, icon: b.icon, label: b.label })));
  });
  return out;
}

/** Groupes proposés à la demande dont la personne ne fait pas encore partie (ni bloquée, ni en attente) */
async function openGroups(user) {
  const rows = await prisma.chatChannel.findMany({
    where: {
      visibility: 'LISTED', isArchived: false,
      NOT: { members: { some: { userId: user.id, status: { in: ['ACTIVE', 'PENDING', 'BLOCKED'] } } } },
    },
    orderBy: [{ position: 'asc' }, { createdAt: 'desc' }],
    take: 6,
    select: { slug: true, name: true, domain: true, capacity: true, _count: { select: { members: { where: { status: 'ACTIVE' } } } } },
  });
  return rows.map((g) => ({ slug: g.slug, title: g.name, domain: g.domain, placesLeft: g.capacity ? Math.max(g.capacity - g._count.members, 0) : null }));
}

/** Mes groupes (membre, admin ou demande en attente) */
async function myGroups(user) {
  const rows = await prisma.chatMember.findMany({
    where: { userId: user.id, status: { in: ['ACTIVE', 'PENDING'] }, channel: { visibility: { not: 'OPEN' }, isArchived: false } },
    take: 6,
    select: { role: true, status: true, channel: { select: { id: true, slug: true, name: true } } },
  });
  const adminIds = rows.filter((r) => r.role === 'ADMIN' && r.status === 'ACTIVE').map((r) => r.channel.id);
  const pending = adminIds.length ? await prisma.chatMember.groupBy({ by: ['channelId'], where: { channelId: { in: adminIds }, status: 'PENDING' }, _count: { _all: true } }) : [];
  const pendingBy = new Map(pending.map((p) => [p.channelId, p._count._all]));
  return rows.map((r) => ({ slug: r.channel.slug, title: r.channel.name, role: r.role, status: r.status, pendingCount: pendingBy.get(r.channel.id) || 0 }));
}

class CommunityFeedService {
  static publicBadgesFor(authorIds) {
    return safely('badges publics', publicBadgesFor(authorIds), new Map());
  }

  static async feed(user) {
    const member = isAdherent(user);
    const [topics, posts, meetings, groups, announcements, counts] = await Promise.all([
      safely('forum', prisma.topic.findMany({
        orderBy: [{ isPinned: 'desc' }, { lastActivityAt: 'desc' }],
        take: 10,
        select: { id: true, title: true, category: true, replyCount: true, isResolved: true, bestReplyId: true, isLocked: true, lastActivityAt: true, createdAt: true },
      }), []),
      safely('blog', prisma.post.findMany({
        where: { status: 'PUBLISHED' },
        orderBy: { publishedAt: 'desc' },
        take: 4,
        select: { id: true, slug: true, title: true, excerpt: true, publishedAt: true, category: true },
      }), []),
      member ? safely('rencontres', require('./meetingService').list(user), []) : [],
      user ? safely('groupes', openGroups(user), []) : [],
      user ? safely('annonces', prisma.chatMessage.findMany({
        // Les annonces reprises des Actualités n'y figurent qu'une fois (l'article est déjà dans la liste)
        where: { deletedAt: null, postId: null, channel: { slug: 'annonces', isArchived: false, visibility: 'OPEN' } },
        orderBy: { createdAt: 'desc' },
        take: 2,
        select: { id: true, body: true, createdAt: true },
      }), []) : [],
      safely('compteurs', Promise.all([
        prisma.topic.count(),
        prisma.topic.count({ where: { replyCount: 0, bestReplyId: null, isResolved: false, isLocked: false } }),
      ]), [0, 0]),
    ]);

    const upcoming = [];
    (meetings || []).filter((m) => m.status === 'LIVE' || m.status === 'UPCOMING').slice(0, 5).forEach((m) => {
      upcoming.push({ type: 'meeting', live: m.status === 'LIVE', title: m.title, excerpt: `Organisé par ${m.organizer}`, at: m.startsAt, url: 'reunions.html' });
    });
    (groups || []).slice(0, 4).forEach((g) => {
      upcoming.push({ type: 'group', title: g.title, excerpt: [g.domain, g.placesLeft === null ? null : (g.placesLeft > 0 ? `${g.placesLeft} place${g.placesLeft > 1 ? 's' : ''} restante${g.placesLeft > 1 ? 's' : ''}` : 'complet')].filter(Boolean).join(' · ') || 'Demandez à rejoindre', at: null, url: `salon.html?salon=${encodeURIComponent(g.slug)}` });
    });
    upcoming.sort((a, b) => (b.live ? 1 : 0) - (a.live ? 1 : 0) || (new Date(a.at || '2999-01-01') - new Date(b.at || '2999-01-01')));

    const recent = [];
    topics.forEach((t) => {
      const unanswered = t.replyCount === 0 && !t.bestReplyId && !t.isResolved && !t.isLocked;
      recent.push({
        type: unanswered ? 'unanswered' : 'question',
        title: t.title,
        excerpt: unanswered ? 'Sans réponse pour le moment : vous pouvez aider.' : (t.isResolved || t.bestReplyId ? 'Résolue ✓' : `${t.replyCount} réponse${t.replyCount > 1 ? 's' : ''}`),
        category: t.category,
        at: t.lastActivityAt || t.createdAt,
        url: `forum-topic.html?id=${encodeURIComponent(t.id)}`,
      });
    });
    posts.forEach((p) => recent.push({ type: 'blog', title: p.title, excerpt: clip(p.excerpt, 140), at: p.publishedAt, url: `blog-post.html?slug=${encodeURIComponent(p.slug)}` }));
    (announcements || []).forEach((m) => recent.push({ type: 'announcement', title: 'Annonce du bureau', excerpt: clip(m.body, 160), at: m.createdAt, url: 'salon.html?salon=annonces' }));
    recent.sort((a, b) => new Date(b.at) - new Date(a.at));

    return {
      audience: member ? 'member' : (user ? 'visitor' : 'public'),
      upcoming,
      recent: recent.slice(0, 14),
      stats: { topics: counts[0], unanswered: counts[1] },
    };
  }

  /**
   * « Mon activité » : ce qui me concerne dans la communauté (mes questions, mes groupes, mes rencontres).
   * Compte connecté uniquement ; les rencontres et groupes ne concernent que les adhérents.
   */
  static async activity(user) {
    const member = isAdherent(user);
    const [topics, meetings, groups, profile, facts] = await Promise.all([
      safely('mes questions', prisma.topic.findMany({
        where: { authorId: user.id },
        orderBy: { lastActivityAt: 'desc' },
        take: 6,
        select: { id: true, title: true, replyCount: true, isResolved: true, bestReplyId: true, lastActivityAt: true },
      }), []),
      member ? safely('mes rencontres', require('./meetingService').list(user), []) : [],
      safely('mes groupes', myGroups(user), []),
      safely('préférences', prisma.user.findUnique({ where: { id: user.id }, select: { forumDigestOptIn: true, forumDisplayName: true, forumSpotlightOptIn: true } }), null),
      safely('badges', badgeFacts(user, member), null),
    ]);
    return {
      audience: member ? 'member' : 'visitor',
      topics: topics.map((t) => {
        const solved = t.isResolved || Boolean(t.bestReplyId);
        return {
          title: t.title,
          replyCount: t.replyCount,
          // Des réponses sont arrivées mais la question n'est pas encore marquée comme résolue : à vous de choisir la meilleure
          status: solved ? 'solved' : (t.replyCount > 0 ? 'to-close' : 'waiting'),
          at: t.lastActivityAt,
          url: `forum-topic.html?id=${encodeURIComponent(t.id)}`,
        };
      }),
      meetings: (meetings || []).filter((m) => m.status === 'LIVE' || m.status === 'UPCOMING').slice(0, 4)
        .map((m) => ({ title: m.title, live: m.status === 'LIVE', at: m.startsAt, url: 'reunions.html' })),
      groups: (groups || []).slice(0, 4)
        .map((g) => ({ title: g.title, role: g.role === 'ADMIN' ? 'mentor' : 'member', pending: g.status === 'PENDING', pendingCount: g.pendingCount || 0, url: `salon.html?salon=${encodeURIComponent(g.slug)}` })),
      digestOptIn: Boolean(profile?.forumDigestOptIn),
      profile: {
        displayName: profile?.forumDisplayName || null,
        spotlightOptIn: Boolean(profile?.forumSpotlightOptIn),
        counts: facts ? { questions: facts.questions, helps: facts.helps, recognized: facts.recognized } : null,
        badges: facts ? buildBadges(facts) : [],
      },
    };
  }

  /**
   * Contenu commun du résumé hebdomadaire : le public (articles de la semaine) est calculé une fois ;
   * la partie adhérent (rencontres des 7 prochains jours, groupes ouverts) l'est pour chaque destinataire.
   */
  static async weeklyPublic(since) {
    return safely('articles de la semaine', prisma.post.findMany({
      where: { status: 'PUBLISHED', publishedAt: { gte: since } },
      orderBy: { publishedAt: 'desc' },
      take: 3,
      select: { slug: true, title: true },
    }), []);
  }

  static async weeklyForMember(user, now) {
    if (!isAdherent(user)) return { meetings: [], groups: [] };
    const horizon = now.getTime() + 7 * 86400000;
    const [meetings, groups] = await Promise.all([
      safely('rencontres de la semaine', require('./meetingService').list(user), []),
      safely('groupes ouverts', openGroups(user), []),
    ]);
    return {
      meetings: (meetings || [])
        .filter((m) => m.status === 'UPCOMING' && new Date(m.startsAt).getTime() <= horizon)
        .slice(0, 3).map((m) => ({ title: m.title, at: m.startsAt })),
      groups: (groups || []).filter((g) => g.placesLeft === null || g.placesLeft > 0).slice(0, 2).map((g) => ({ title: g.title })),
    };
  }
}

module.exports = CommunityFeedService;
