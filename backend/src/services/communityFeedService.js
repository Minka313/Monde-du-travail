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

class CommunityFeedService {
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
      member ? safely('groupes', require('./mentorGroupService').list(user).then((r) => r.groups), []) : [],
      member ? safely('annonces', prisma.chatMessage.findMany({
        where: { deletedAt: null, channel: { slug: 'annonces', isArchived: false, isPrivate: false } },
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
    (groups || []).filter((g) => g.status === 'OPEN').slice(0, 4).forEach((g) => {
      upcoming.push({ type: 'group', title: g.title, excerpt: [g.domain, g.placesLeft > 0 ? `${g.placesLeft} place${g.placesLeft > 1 ? 's' : ''} restante${g.placesLeft > 1 ? 's' : ''}` : 'complet'].filter(Boolean).join(' · '), at: null, url: 'groupes.html' });
    });
    upcoming.sort((a, b) => (b.live ? 1 : 0) - (a.live ? 1 : 0) || (new Date(a.at || '2999-01-01') - new Date(b.at || '2999-01-01')));

    const recent = [];
    topics.forEach((t) => {
      const unanswered = t.replyCount === 0 && !t.bestReplyId && !t.isResolved && !t.isLocked;
      recent.push({
        type: unanswered ? 'unanswered' : 'question',
        title: t.title,
        excerpt: unanswered ? 'Sans réponse pour le moment : tu peux aider.' : (t.isResolved || t.bestReplyId ? 'Résolue ✓' : `${t.replyCount} réponse${t.replyCount > 1 ? 's' : ''}`),
        category: t.category,
        at: t.lastActivityAt || t.createdAt,
        url: `forum-topic.html?id=${encodeURIComponent(t.id)}`,
      });
    });
    posts.forEach((p) => recent.push({ type: 'blog', title: p.title, excerpt: clip(p.excerpt, 140), at: p.publishedAt, url: `blog-post.html?slug=${encodeURIComponent(p.slug)}` }));
    (announcements || []).forEach((m) => recent.push({ type: 'announcement', title: 'Annonce du bureau', excerpt: clip(m.body, 160), at: m.createdAt, url: 'salon.html' }));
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
    const [topics, meetings, groups, profile] = await Promise.all([
      safely('mes questions', prisma.topic.findMany({
        where: { authorId: user.id },
        orderBy: { lastActivityAt: 'desc' },
        take: 6,
        select: { id: true, title: true, replyCount: true, isResolved: true, bestReplyId: true, lastActivityAt: true },
      }), []),
      member ? safely('mes rencontres', require('./meetingService').list(user), []) : [],
      member ? safely('mes groupes', require('./mentorGroupService').list(user).then((r) => r.groups), []) : [],
      safely('préférences', prisma.user.findUnique({ where: { id: user.id }, select: { forumDigestOptIn: true } }), null),
    ]);
    return {
      audience: member ? 'member' : 'visitor',
      topics: topics.map((t) => {
        const solved = t.isResolved || Boolean(t.bestReplyId);
        return {
          title: t.title,
          replyCount: t.replyCount,
          // Des réponses sont arrivées mais la question n'est pas encore marquée comme résolue : à toi de choisir la meilleure
          status: solved ? 'solved' : (t.replyCount > 0 ? 'to-close' : 'waiting'),
          at: t.lastActivityAt,
          url: `forum-topic.html?id=${encodeURIComponent(t.id)}`,
        };
      }),
      meetings: (meetings || []).filter((m) => m.status === 'LIVE' || m.status === 'UPCOMING').slice(0, 4)
        .map((m) => ({ title: m.title, live: m.status === 'LIVE', at: m.startsAt, url: 'reunions.html' })),
      groups: (groups || []).filter((g) => g.myStatus === 'ACTIVE' || g.myStatus === 'PENDING' || (g.canManage && g.mentor?.id === user.id)).slice(0, 4)
        .map((g) => ({ title: g.title, role: g.canManage && g.mentor?.id === user.id ? 'mentor' : 'member', pending: g.myStatus === 'PENDING', pendingCount: g.pendingCount || 0, url: 'groupes.html' })),
      digestOptIn: Boolean(profile?.forumDigestOptIn),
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
      safely('groupes ouverts', require('./mentorGroupService').list(user).then((r) => r.groups), []),
    ]);
    return {
      meetings: (meetings || [])
        .filter((m) => m.status === 'UPCOMING' && new Date(m.startsAt).getTime() <= horizon)
        .slice(0, 3).map((m) => ({ title: m.title, at: m.startsAt })),
      groups: (groups || []).filter((g) => g.status === 'OPEN' && !g.myStatus && g.placesLeft > 0).slice(0, 2).map((g) => ({ title: g.title })),
    };
  }
}

module.exports = CommunityFeedService;
