const prisma = require('../config/database');
const NotificationService = require('./notificationService');
const logger = require('../utils/logger');

/**
 * Fraîcheur des ressources : chaque lundi, l'équipe qui gère les ressources (Présidence et porteurs de la permission
 * `opportunite.update`) reçoit un rappel des fiches publiées dont la dernière vérification date de plus de 60 jours.
 * Une fiche close (date limite dépassée, non récurrente) n'est plus à vérifier. Un seul rappel par personne et par semaine.
 */
const STALE_DAYS = 60;
const CLOSED_GRACE_DAYS = 30;
const DAY = 86400000;
const LISTED = 3;

class OpportunityFreshnessService {
  static STALE_DAYS = STALE_DAYS;

  /** Fiches publiées à revérifier, les plus anciennes d'abord */
  static async findStale(now = new Date()) {
    const staleBefore = new Date(now.getTime() - STALE_DAYS * DAY);
    const closedBefore = new Date(now.getTime() - CLOSED_GRACE_DAYS * DAY);
    return prisma.opportunity.findMany({
      where: {
        status: 'PUBLISHED',
        AND: [
          { OR: [{ lastVerifiedAt: null }, { lastVerifiedAt: { lt: staleBefore } }] },
          // Les guides, documents et concours récurrents restent d'actualité ; une annonce close depuis longtemps non
          { OR: [{ recurring: true }, { deadline: null }, { deadline: { gte: closedBefore } }] },
        ],
      },
      orderBy: [{ lastVerifiedAt: { sort: 'asc', nulls: 'first' } }, { title: 'asc' }],
      select: { id: true, title: true, lastVerifiedAt: true },
    });
  }

  static async sendWeeklyReminder(now = new Date()) {
    if (now.getUTCDay() !== 1 || now.getUTCHours() < 8) return { stale: 0, sent: 0 };
    const stale = await this.findStale(now);
    if (!stale.length) return { stale: 0, sent: 0 };

    const team = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [
          { role: 'ULTRA_ADMIN' },
          { adminRoles: { some: { isActive: true, status: 'APPROVED', role: { permissions: { some: { permission: { code: 'opportunite.update' } } } } } } },
        ],
      },
      select: { id: true },
    });

    const week = now.toISOString().slice(0, 10);
    const keyOf = (userId) => `OPPORTUNITY:FRESHNESS:${week}:${userId}`;
    const already = new Set((await prisma.notification.findMany({
      where: { dedupeKey: { in: team.map((u) => keyOf(u.id)) } },
      select: { dedupeKey: true },
    })).map((n) => n.dedupeKey));

    const titles = stale.slice(0, LISTED).map((o) => `« ${o.title} »`).join(', ');
    const more = stale.length > LISTED ? ` et ${stale.length - LISTED} autre${stale.length - LISTED > 1 ? 's' : ''}` : '';
    const message = `${stale.length} ressource${stale.length > 1 ? 's' : ''} publiée${stale.length > 1 ? 's' : ''} n'${stale.length > 1 ? 'ont' : 'a'} pas été vérifiée${stale.length > 1 ? 's' : ''} depuis plus de ${STALE_DAYS} jours : ${titles}${more}. Reprenez la source officielle et cochez « vérifié aujourd'hui ».`;

    let sent = 0;
    for (const user of team.filter((u) => !already.has(keyOf(u.id)))) {
      try {
        await NotificationService.createNotification({
          userId: user.id,
          type: 'SYSTEM',
          title: '🔎 Ressources à revérifier',
          message,
          url: '/admin-frontend/index.html#opportunites',
          dedupeKey: keyOf(user.id),
        });
        sent += 1;
      } catch (error) {
        logger.warn(`[Fraîcheur des ressources] notification non envoyée : ${error.message}`);
      }
    }
    return { stale: stale.length, sent };
  }
}

module.exports = OpportunityFreshnessService;
