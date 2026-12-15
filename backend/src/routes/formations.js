const express = require('express');
const router = express.Router();
const formationController = require('../controllers/formationController');
const { authenticate, authorize, authorizeMember, optionalAuth } = require('../middleware/auth');
const AdminApprovalMiddleware = require('../middleware/adminApproval');
const { requireModulePermission } = require('../middleware/moduleScope');
const requireReauth = require('../middleware/reauth');
const validate = require('../middleware/validate');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');

const formationSchema = z.object({
  body: z.object({
    title: z.string().min(3, 'Titre requis'),
    description: z.string().min(10, 'Description requise'),
    content: z.string().optional().nullable(),
    icon: z.string().optional().nullable(),
    image: z.string().optional().nullable(),
    category: z.string().max(100).optional().nullable(),
    startDate: z.string().optional().nullable(),
    endDate: z.string().optional().nullable(),
    duration: z.string().optional().nullable(),
    location: z.string().optional().nullable(),
    objectives: z.string().optional().nullable(),
    prerequisites: z.string().optional().nullable(),
    targetAudience: z.string().optional().nullable(),
    syllabus: z.any().optional().nullable(),
    certification: z.string().optional().nullable(),
    videoUrl: z.string().optional().nullable(),
    registrationOpen: z.boolean().optional(),
  }),
});

const bulkDeleteSchema = z.object({
  body: z.object({
    ids: z.array(z.string()).min(1, 'Au moins un identifiant requis').max(100, '100 suppressions maximum par lot'),
  }),
});

const registrationSchema = z.object({
  body: z.object({
    name: z.string().min(2, 'Nom complet requis (au moins 2 caractères)'),
    email: z.string().email('Adresse email valide requise'),
    phone: z.string().optional().nullable(),
    motivation: z.string().optional().nullable(),
  }),
});

const updateRegistrationStatusSchema = z.object({
  body: z.object({
    status: z.enum(['PENDING', 'CONFIRMED', 'ATTENDED', 'CANCELLED']),
  }),
});

const registrationToggleSchema = z.object({
  body: z.object({ open: z.boolean() }).strict(),
});

const alertEmailSchema = z.object({ body: z.object({ email: z.string().trim().email('Adresse e-mail invalide').max(200) }).strict() });
const alertTokenSchema = z.object({ body: z.object({ token: z.string().regex(/^[a-f0-9]{48}$/, 'Lien invalide') }).strict() });
// Alerte « prochaine session » : quelques demandes par heure et par adresse IP
const alertLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Trop de demandes. Réessayez dans une heure.' },
});

const adminGate = [authenticate, AdminApprovalMiddleware.middleware, requireModulePermission('formation')];

// Routes publiques : uniquement le contenu publié
router.get('/', formationController.getPublishedFormations);
router.get('/categories', formationController.getCategories);

// Alerte « prochaine session » (publique, double confirmation par e-mail) — avant les routes avec :id
router.post('/alerts', alertLimiter, validate(alertEmailSchema), formationController.subscribeAlert);
router.post('/alerts/confirm', alertLimiter, validate(alertTokenSchema), formationController.confirmAlert);
router.post('/alerts/unsubscribe', alertLimiter, validate(alertTokenSchema), formationController.unsubscribeAlert);
router.get('/alerts/count', ...adminGate, authorize('formation.read'), formationController.alertCounts);

// Inscription publique à une session de formation
// Formations réservées aux adhérents du club (pas aux comptes visiteurs ni aux anonymes)
router.post('/:id/register', authenticate, authorizeMember, validate(registrationSchema), formationController.registerCandidate);

// Liste admin (filtres statut / mes créations / recherche) — avant /:id
router.get('/admin/list', ...adminGate, authorize('formation.read'), formationController.getFormationsForAdmin);

// Inscrits d'une formation (espace admin)
router.get('/:id/registrations', ...adminGate, authorize('formation.read'), formationController.getRegistrations);
router.put('/registrations-open', ...adminGate, authorize('formation.update'), validate(registrationToggleSchema), formationController.setGlobalRegistrationsOpen);
router.patch('/registrations/:registrationId', ...adminGate, authorize('formation.update'), validate(updateRegistrationStatusSchema), formationController.updateRegistrationStatus);

// Salle Virtuelle (Visioconférence Jitsi Meet)
router.get('/:id/visio', optionalAuth, formationController.getVisioSession);
router.post('/:id/visio/join', optionalAuth, formationController.joinVisio);
router.post('/:id/visio/start', ...adminGate, authorize('formation.update'), formationController.startVisioSession);
router.post('/:id/visio/stop', ...adminGate, authorize('formation.update'), formationController.stopVisioSession);

router.get('/:id', optionalAuth, formationController.getFormationById);

// Gestion (authentifiée, cloisonnée au module formation)
router.post('/', ...adminGate, authorize('formation.create'), validate(formationSchema), formationController.createFormation);
router.put('/:id', ...adminGate, authorize('formation.update'), validate(formationSchema), formationController.updateFormation);
router.delete('/:id', ...adminGate, authorize('formation.delete'), formationController.deleteFormation);

// Suppression massive : action critique (double confirmation par mot de passe)
router.post('/bulk-delete', ...adminGate, authorize('formation.delete'), requireReauth, validate(bulkDeleteSchema), formationController.bulkDeleteFormations);

// Workflow éditorial
router.post('/:id/submit', ...adminGate, authorize('formation.update'), formationController.submitFormation);
router.post('/:id/publish', ...adminGate, authorize('formation.publish'), formationController.publishFormation);
router.post('/:id/unpublish', ...adminGate, authorize('formation.publish'), formationController.unpublishFormation);
router.patch('/:id/registration-open', ...adminGate, authorize('formation.update'), validate(registrationToggleSchema), formationController.setRegistrationOpen);
router.post('/:id/archive', ...adminGate, authorize('formation.archive'), formationController.archiveFormation);

module.exports = router;
