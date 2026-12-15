const prisma = require('../config/database');
const NotificationService = require('./notificationService');
const logger = require('../utils/logger');
const { BadRequestError, NotFoundError } = require('../utils/errors');
const { REFERENCE_CATEGORIES } = require('./opportunityService');

/**
 * Suivi de résultats (déclaratif). Un jeune dit où il en est pour une annonce ; ses réponses restent privées,
 * seuls des chiffres agrégés et anonymes sont exploités (mesure d'impact). Ces chiffres sont déclarés :
 * ils ne sont jamais présentés comme vérifiés.
 */
const STATUSES = ['APPLIED', 'SUCCEEDED', 'NOT_SELECTED', 'DID_NOT_APPLY'];
const CLUB_HELPED = ['YES', 'PARTLY', 'NO'];
// Seuls ces statuts permettent de dire si le club a aidé (on n'interroge pas quelqu'un qui n'a pas candidaté)
const ASKS_CLUB_HELP = ['APPLIED', 'SUCCEEDED', 'NOT_SELECTED'];

// Relance : de 3 à 21 jours après la date limite, pour une annonce suivie en favori sans réponse
const FOLLOW_UP_AFTER_DAYS = 3;
const FOLLOW_UP_WINDOW_DAYS = 21;
const FOLLOW_UP_BATCH = 200;
const DAY = 86400000;

const dto = (row) => ({
  opportunityId: row.opportunityId,
  status: row.status,
  clubHelped: row.clubHelped,
  updatedAt: row.updatedAt,
  opportunity: row.opportunity ? { id: row.opportunity.id, title: row.opportunity.title, slug: row.opportunity.slug, category: row.opportunity.category } : undefined,
});

class OutcomeService {
  static STATUSES = STATUSES;

  static async list(userId) {
    const rows = await prisma.opportunityOutcome.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: { opportunity: { select: { id: true, title: true, slug: true, category: true } } },
    });
    return rows.map(dto);
  }

  static async set(userId, opportunityId, { status, clubHelped }) {
    if (!STATUSES.includes(status)) throw new BadRequestError('Statut invalide');
    if (clubHelped != null && !CLUB_HELPED.includes(clubHelped)) throw new BadRequestError('Réponse invalide');
    const opportunity = await prisma.opportunity.findUnique({ where: { id: opportunityId }, select: { id: true, status: true, category: true } });
    if (!opportunity || opportunity.status !== 'PUBLISHED') throw new NotFoundError('Annonce introuvable');
    if (REFERENCE_CATEGORIES.includes(opportunity.category)) throw new BadRequestError("Le suivi concerne les candidatures, pas les guides ni les documents");
    const help = ASKS_CLUB_HELP.includes(status) ? (clubHelped || null) : null;
    const row = await prisma.opportunityOutcome.upsert({
      where: { userId_opportunityId: { userId, opportunityId } },
      update: { status, clubHelped: help },
      create: { userId, opportunityId, status, clubHelped: help },
      include: { opportunity: { select: { id: true, title: true, slug: true, category: true } } },
    });
    return dto(row);
  }

  static async remove(userId, opportunityId) {
    await prisma.opportunityOutcome.deleteMany({ where: { userId, opportunityId } });
  }

  /**
   * Relance (passage horaire) : « Alors, votre candidature ? » une seule fois par personne et par annonce,
   * à ceux qui suivaient l'annonce en favori et n'ont encore rien déclaré.
   */
  static async sendFollowUps(now = new Date()) {
    const from = new Date(now.getTime() - FOLLOW_UP_WINDOW_DAYS * DAY);
    const to = new Date(now.getTime() - FOLLOW_UP_AFTER_DAYS * DAY);
    const rows = await prisma.$queryRaw`
      SELECT u.id AS "userId", o.id AS "opportunityId", o.title, o.slug
      FROM opportunities o
      JOIN user_saved_data d ON d.key = 'opp:favorites' AND jsonb_typeof(d.value) = 'array' AND jsonb_exists(d.value, o.id)
      JOIN users u ON u.id = d."userId" AND u."isActive" = true
      WHERE o.status = 'PUBLISHED' AND o.category NOT IN ('GUIDE', 'DOCUMENT')
        AND o.deadline IS NOT NULL AND o.deadline >= ${from} AND o.deadline <= ${to}
        AND NOT EXISTS (SELECT 1 FROM opportunity_outcomes x WHERE x."userId" = u.id AND x."opportunityId" = o.id)
        -- Déjà relancé : on n'envoie (et ne pousse) jamais deux fois la même relance
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n."dedupeKey" = 'outcome-followup:' || u.id || ':' || o.id)
      LIMIT ${FOLLOW_UP_BATCH}`;
    let sent = 0;
    for (const r of rows) {
      try {
        await NotificationService.createNotification({
          userId: r.userId,
          type: 'SYSTEM',
          title: '🎯 Alors, votre candidature ?',
          message: `Vous suiviez « ${r.title} ». Dites-nous où vous en êtes : ça nous aide à savoir ce que le club vous apporte, et ça reste privé.`,
          url: `/ressource?slug=${encodeURIComponent(r.slug || r.opportunityId)}#outcome`,
          dedupeKey: `outcome-followup:${r.userId}:${r.opportunityId}`,
        });
        sent += 1;
      } catch (err) {
        logger.warn(`[Suivi de résultats] relance non envoyée : ${err.message}`);
      }
    }
    return { candidates: rows.length, sent };
  }
}

module.exports = OutcomeService;
