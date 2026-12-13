const express = require('express');
const AnalyticsController = require('../controllers/analyticsController');
const { optionalAuth, authenticate, authorizeAdmin } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');

const router = express.Router();

// Endpoint public de tracking de visite classique
router.post('/track', optionalAuth, AnalyticsController.track);

// Nouveaux endpoints du Système d'Impact & d'Orientation
// Ingestion asynchrone d'événements d'orientation (vues métiers, clics formations, sondages)
router.post('/events', optionalAuth, AnalyticsController.trackEvents);

// Profilage progressif sans friction (Lycéen, Étudiant, Pro, Reconversion)
router.post('/profile', optionalAuth, AnalyticsController.setProfile);

// Profil visiteur détaillé (facultatif, anonyme) et temps passé sur les pages
router.get('/visitor-options', AnalyticsController.getVisitorOptions);
router.post('/visitor-profile', optionalAuth, AnalyticsController.saveVisitorProfile);
router.get('/visitor-profile/me', authenticate, AnalyticsController.getMyVisitorProfile);
router.post('/engagement', express.text({ type: ['text/plain', 'application/json'], limit: '2kb' }), AnalyticsController.recordEngagement);

// Endpoints sécurisés réservés aux administrateurs autorisés (Ultra Admin / analytics.read)
router.get('/visitors', authenticate, authorizeAdmin, authorize(['analytics.read', '*']), AnalyticsController.getVisitorOverview);

// Mesure d'impact : jeunes réellement accompagnés (JSON, ou CSV avec ?format=csv)
router.get('/impact', authenticate, authorizeAdmin, authorize(['analytics.read', '*']), async (req, res, next) => {
  try {
    const ImpactService = require('../services/impactService');
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 730);
    const impact = await ImpactService.get(new Date(Date.now() - days * 86400000));
    if (req.query.format === 'csv') {
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="impact-${days}j.csv"` });
      return res.send(`﻿${ImpactService.toCsv(impact)}`);
    }
    // Le CSV est inclus : l'écran d'administration le télécharge sans second appel (une seule définition des chiffres)
    return res.json({ success: true, data: { days, ...impact, csv: ImpactService.toCsv(impact) } });
  } catch (error) {
    return next(error);
  }
});
router.get('/overview', authenticate, authorizeAdmin, authorize(['analytics.read', '*']), AnalyticsController.getVisitorOverview);
router.get('/presence', authenticate, authorizeAdmin, authorize(['analytics.read', '*']), AnalyticsController.getMostActiveMembers);
router.get('/profiles', authenticate, authorizeAdmin, authorize(['analytics.read', '*']), AnalyticsController.getVisitorDashboard);
router.get('/impact-stats', authenticate, authorizeAdmin, authorize(['analytics.read', '*']), AnalyticsController.getImpactStats);

module.exports = router;

