const prisma = require('../config/database');
const OpportunityFreshnessService = require('./opportunityFreshnessService');

/**
 * « À traiter » : tout ce qui attend une action de la Présidence, en un coup d'œil.
 * Chaque ligne indique le module de l'admin où traiter la chose.
 */
class PrioritiesService {
  static async summary() {
    const safe = (promise, fallback = 0) => promise.catch(() => fallback);
    const [listening, memberships, mentorRequests, mentorApplications, positionReports, resourceReports, suggestions, stale, approvals, alerts] = await Promise.all([
      safe(prisma.listeningThread.count({ where: { status: 'OPEN' } })),
      safe(prisma.membershipRequest.count({ where: { status: 'PENDING' } })),
      safe(prisma.mentorRequest.count({ where: { status: 'PENDING' } })),
      safe(prisma.mentorApplication.count({ where: { status: 'PENDING' } })),
      safe(prisma.positionReport.count({ where: { status: 'SUBMITTED' } })),
      safe(prisma.opportunityReport.count({ where: { status: 'OPEN' } })),
      safe(prisma.contentSuggestion.count({ where: { status: 'OPEN' } })),
      safe(OpportunityFreshnessService.findStale().then((rows) => rows.length)),
      safe(prisma.approvalWorkflow.count({ where: { status: 'PENDING' } })),
      safe(prisma.formationAlert.count({ where: { confirmedAt: { not: null } } })),
    ]);
    const items = [
      { key: 'ecoute', module: 'ecoute', icon: '🗨️', count: listening, label: (n) => `message${n > 1 ? 's' : ''} de jeunes en attente de réponse`, urgent: true },
      { key: 'adhesions', module: 'users', icon: '🤝', count: memberships, label: (n) => `demande${n > 1 ? 's' : ''} d'adhésion à examiner`, urgent: true },
      { key: 'mentor_requests', module: 'mentorat', icon: '🧑‍🏫', count: mentorRequests, label: (n) => `demande${n > 1 ? 's' : ''} de mentor à traiter`, urgent: true },
      { key: 'mentor_applications', module: 'mentorat', icon: '🌟', count: mentorApplications, label: (n) => `candidature${n > 1 ? 's' : ''} de mentor à examiner`, urgent: false },
      { key: 'approvals', module: 'approvals', icon: '✅', count: approvals, label: (n) => `approbation${n > 1 ? 's' : ''} en attente`, urgent: false },
      { key: 'rapports', module: 'rapports', icon: '📑', count: positionReports, label: (n) => `rapport${n > 1 ? 's' : ''} du bureau à examiner`, urgent: false },
      { key: 'signalements', module: 'opportunites', icon: '🚩', count: resourceReports, label: (n) => `signalement${n > 1 ? 's' : ''} d'erreur sur des ressources`, urgent: false },
      { key: 'suggestions', module: 'suggestions', icon: '✏️', count: suggestions, label: (n) => `proposition${n > 1 ? 's' : ''} de mentors sur des fiches`, urgent: false },
      { key: 'fraicheur', module: 'opportunites', icon: '⏳', count: stale, label: (n) => `ressource${n > 1 ? 's' : ''} à revérifier (plus de ${OpportunityFreshnessService.STALE_DAYS} jours)`, urgent: false },
    ].map((i) => ({ key: i.key, module: i.module, icon: i.icon, count: i.count, text: i.label(i.count), urgent: i.urgent }));
    const todo = items.filter((i) => i.count > 0);
    return {
      total: todo.reduce((n, i) => n + i.count, 0),
      items: todo,
      info: { formationAlerts: alerts },
    };
  }
}

module.exports = PrioritiesService;
