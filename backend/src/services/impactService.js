const prisma = require('../config/database');

/**
 * Mesure d'impact : combien de jeunes le club a-t-il réellement accompagnés ?
 *
 * Trois niveaux, à ne jamais confondre :
 *  - visiteurs : personnes venues sur le site (profils visiteurs anonymes) ;
 *  - inscrits : comptes actifs (adhérents et comptes gratuits) ;
 *  - accompagnés : personnes ayant bénéficié d'au moins UNE action concrète du club (voir ACTIONS).
 *
 * Une personne n'est comptée qu'une fois, quel que soit le nombre d'actions. Les comptes de l'équipe
 * (administrateurs, mentors) sont exclus : on mesure les jeunes, pas ceux qui les accompagnent.
 */
const ACTIONS = [
  { key: 'riasec', short: 'Test d\'orientation', label: 'Test d\'orientation enregistré sur son compte' },
  { key: 'formation', short: 'Formation', label: 'Inscription confirmée à une formation' },
  { key: 'mentoring', short: 'Mentorat individuel', label: 'Mentorat individuel (binôme actif ou séance réalisée)' },
  { key: 'group', short: 'Groupe de mentorat', label: 'Membre d\'un groupe de mentorat' },
];
const PROFILE_LABELS = {
  LYCEEN: 'Lycéens et élèves', ETUDIANT: 'Étudiants', DIPLOME: 'Jeunes diplômés', EMPLOI: 'En recherche d\'emploi',
  ENTREPRENEUR: 'Entrepreneurs', AUTRE: 'Autre', null: 'Situation non précisée',
};

// Une ligne par personne accompagnée : première date, actions concernées, situation
async function accompaniedRows() {
  return prisma.$queryRaw`
    WITH actions AS (
      SELECT "userId" AS user_id, 'riasec' AS kind, "updatedAt" AS at
        FROM user_saved_data WHERE key = 'lmdt_riasec_result' AND value IS NOT NULL AND value::text <> 'null'
      UNION ALL
      SELECT "userId", 'formation', "createdAt" FROM formation_registrations
        WHERE "userId" IS NOT NULL AND status = 'CONFIRMED'
      UNION ALL
      SELECT m."menteeId", 'mentoring', m."createdAt" FROM mentorships m
        WHERE m."menteeId" IS NOT NULL
          AND (m.status = 'ACTIVE' OR EXISTS (SELECT 1 FROM mentor_sessions s WHERE s."mentorshipId" = m.id AND s.status = 'DONE'))
      UNION ALL
      SELECT "userId", 'group', COALESCE("decidedAt", "createdAt") FROM mentor_group_members WHERE status = 'ACTIVE'
    )
    SELECT a.user_id AS "userId", MIN(a.at) AS "firstAt", array_agg(DISTINCT a.kind) AS kinds, u."profileType" AS "profileType"
    FROM actions a
    JOIN users u ON u.id = a.user_id
    WHERE u."isActive" = true
      AND u.role NOT IN ('ADMIN', 'ULTRA_ADMIN')
      AND NOT EXISTS (
        SELECT 1 FROM user_admin_roles r JOIN admin_roles ar ON ar.id = r."adminRoleId"
        WHERE r."userId" = u.id AND r."isActive" = true AND ar.name = 'MENTOR_EXPERT'
      )
    GROUP BY a.user_id, u."profileType"`;
}

const monthKey = (d) => new Date(d).toISOString().slice(0, 7);

class ImpactService {
  static ACTIONS = ACTIONS;

  /** @param {Date} since début de la période pour « nouveaux » et pour les visiteurs */
  static async get(since, now = new Date()) {
    const [rows, visitors, newAccounts, totalAccounts, resourceViews, favoriteUsers] = await Promise.all([
      accompaniedRows(),
      prisma.visitorProfile.count({ where: { lastSeenAt: { gte: since } } }),
      prisma.user.count({ where: { createdAt: { gte: since }, isActive: true } }),
      prisma.user.count({ where: { isActive: true } }),
      prisma.analyticsEvent.count({ where: { eventType: 'opportunity_view', createdAt: { gte: since } } }),
      prisma.userSavedData.count({ where: { key: 'opp:favorites', updatedAt: { gte: since } } }),
    ]);

    const byAction = Object.fromEntries(ACTIONS.map((a) => [a.key, 0]));
    const byProfile = new Map();
    const byMonth = new Map();
    let newInPeriod = 0;
    rows.forEach((r) => {
      (r.kinds || []).forEach((k) => { if (k in byAction) byAction[k] += 1; });
      const profile = r.profileType || null;
      byProfile.set(profile, (byProfile.get(profile) || 0) + 1);
      const first = new Date(r.firstAt);
      if (first >= since) newInPeriod += 1;
      byMonth.set(monthKey(first), (byMonth.get(monthKey(first)) || 0) + 1);
    });

    // 12 derniers mois, y compris ceux sans nouvelle personne accompagnée
    const monthly = [];
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = monthKey(d);
      monthly.push({ month: key, count: byMonth.get(key) || 0 });
    }

    return {
      since,
      definition: ACTIONS.map((a) => a.label),
      funnel: {
        visitors,
        accounts: { total: totalAccounts, new: newAccounts },
        accompanied: { total: rows.length, new: newInPeriod },
        // Part des inscrits ayant bénéficié d'une action concrète (jamais > 100 %)
        accompaniedRate: totalAccounts ? Math.min(rows.length / totalAccounts, 1) : 0,
      },
      byAction: ACTIONS.map((a) => ({ key: a.key, label: a.label, short: a.short, count: byAction[a.key] })),
      byProfile: [...byProfile.entries()]
        .map(([type, count]) => ({ type, label: PROFILE_LABELS[type] || type, count }))
        .sort((a, b) => b.count - a.count),
      monthly,
      resources: { views: resourceViews, usersWithFavorites: favoriteUsers },
    };
  }

  /** Export CSV (rapports de partenaires) : mêmes chiffres que l'écran, séparateur « ; » pour Excel en français */
  static toCsv(impact) {
    const line = (...cells) => cells.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';');
    return [
      line('Indicateur', 'Valeur'),
      line('Visiteurs (période)', impact.funnel.visitors),
      line('Comptes actifs (total)', impact.funnel.accounts.total),
      line('Nouveaux comptes (période)', impact.funnel.accounts.new),
      line('Jeunes accompagnés (total)', impact.funnel.accompanied.total),
      line('Nouveaux jeunes accompagnés (période)', impact.funnel.accompanied.new),
      '',
      line('Type d\'accompagnement', 'Personnes'),
      ...impact.byAction.map((a) => line(a.label, a.count)),
      '',
      line('Situation', 'Jeunes accompagnés'),
      ...impact.byProfile.map((p) => line(p.label, p.count)),
      '',
      line('Mois', 'Nouveaux jeunes accompagnés'),
      ...impact.monthly.map((m) => line(m.month, m.count)),
    ].join('\r\n');
  }
}

module.exports = ImpactService;
