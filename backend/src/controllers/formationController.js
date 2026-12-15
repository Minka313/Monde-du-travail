const formationService = require('../services/formationService');
const SettingsService = require('../services/settingsService');
const FormationAlertService = require('../services/formationAlertService');
const AuditService = require('../services/auditService');
const ApprovalService = require('../services/approvalService');
const RbacService = require('../services/rbacService');
const { BadRequestError } = require('../utils/errors');

class FormationController {
  // Liste publique : uniquement le contenu publié
  static async getPublishedFormations(req, res, next) {
    try {
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
      const filter = req.query.category || req.query.search ? req.query : undefined;
      const formations = await formationService.getPublishedFormations(filter);
      res.json({ success: true, data: formations });
    } catch (error) {
      next(error);
    }
  }

  // Liste des catégories existantes
  static async getCategories(req, res, next) {
    try {
      res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
      const categories = await formationService.getCategories();
      res.json({ success: true, data: categories });
    } catch (error) {
      next(error);
    }
  }

  // Liste admin avec filtres (statut, « mes créations », recherche)
  static async getFormationsForAdmin(req, res, next) {
    try {
      const result = await formationService.getFormationsForAdmin({
        ...req.query,
        userId: req.user.id,
      });
      res.json({ success: true, data: result.formations, pagination: result.pagination });
    } catch (error) {
      next(error);
    }
  }

  static async getFormationById(req, res, next) {
    try {
      const formation = await formationService.getFormationById(req.params.id);

      // Le contenu non publié n'est pas exposé publiquement
      if (formation.status !== 'PUBLISHED') {
        let canRead = false;
        if (req.user) {
          const { permissions } = await RbacService.getUserAdminContext(req.user.id);
          canRead = permissions.includes('*') || permissions.includes('formation.read');
        }
        if (!canRead) {
          return res.status(404).json({
            success: false,
            message: 'Formation non trouvée',
          });
        }
      }

      // Salle visio : réservée aux administrateurs ici (les participants passent par /visio)
      let isStaff = false;
      if (req.user) {
        const { permissions } = await RbacService.getUserAdminContext(req.user.id);
        isStaff = req.user.role === 'ULTRA_ADMIN' || permissions.includes('*') || permissions.includes('formation.read');
      }
      res.json({ success: true, data: isStaff ? formation : formationService.withoutRoom(formation) });
    } catch (error) {
      next(error);
    }
  }

  static async createFormation(req, res, next) {
    try {
      const formation = await formationService.createFormation(req.body, req.user.id);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.create',
        module: 'formation',
        resource: 'Formation',
        resourceId: formation.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        metadata: { title: formation.title },
      });

      res.status(201).json({ success: true, message: 'Formation créée (brouillon)', data: formation });
    } catch (error) {
      next(error);
    }
  }

  static async updateFormation(req, res, next) {
    try {
      const formation = await formationService.updateFormation(req.params.id, req.body);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.update',
        module: 'formation',
        resource: 'Formation',
        resourceId: formation.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        metadata: { title: formation.title },
      });

      res.json({ success: true, message: 'Formation mise à jour', data: formation });
    } catch (error) {
      next(error);
    }
  }

  // Soumettre à validation : PENDING_REVIEW + création du workflow d'approbation
  static async submitFormation(req, res, next) {
    try {
      const formation = await formationService.submitFormation(req.params.id);

      try {
        await ApprovalService.createApprovalRequest({
          resourceType: 'Formation',
          resourceId: formation.id,
          action: 'publish',
          createdById: req.user.id,
          comment: `Publication de la formation « ${formation.title} »`,
        });
      } catch (error) {
        if (!(error instanceof BadRequestError)) throw error;
        // Une demande existe déjà : la soumission reste valide
      }

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.submit',
        module: 'formation',
        resource: 'Formation',
        resourceId: formation.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        result: 'PENDING',
        metadata: { title: formation.title },
      });

      res.json({ success: true, message: 'Formation soumise à validation', data: formation });
    } catch (error) {
      next(error);
    }
  }

  static async publishFormation(req, res, next) {
    try {
      const formation = await formationService.publishFormation(req.params.id);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.publish',
        module: 'formation',
        resource: 'Formation',
        resourceId: formation.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        result: 'PUBLISHED',
        metadata: { title: formation.title },
      });

      res.json({ success: true, message: 'Formation publiée', data: formation });
    } catch (error) {
      next(error);
    }
  }

  static async unpublishFormation(req, res, next) {
    try {
      const formation = await formationService.unpublishFormation(req.params.id);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.unpublish',
        module: 'formation',
        resource: 'Formation',
        resourceId: formation.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        result: 'DRAFT',
        metadata: { title: formation.title },
      });

      res.json({ success: true, message: 'Formation dépubliée', data: formation });
    } catch (error) {
      next(error);
    }
  }

  static async archiveFormation(req, res, next) {
    try {
      const formation = await formationService.archiveFormation(req.params.id);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.archive',
        module: 'formation',
        resource: 'Formation',
        resourceId: formation.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        result: 'ARCHIVED',
        metadata: { title: formation.title },
      });

      res.json({ success: true, message: 'Formation archivée', data: formation });
    } catch (error) {
      next(error);
    }
  }

  static async deleteFormation(req, res, next) {
    try {
      const formation = await formationService.getFormationById(req.params.id);
      await formationService.deleteFormation(req.params.id);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.delete',
        module: 'formation',
        resource: 'Formation',
        resourceId: req.params.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        metadata: { title: formation.title },
      });

      res.json({ success: true, message: 'Formation supprimée' });
    } catch (error) {
      next(error);
    }
  }

  // Suppression massive : action critique (double confirmation par mot de passe)
  static async bulkDeleteFormations(req, res, next) {
    try {
      const { ids } = req.body;
      const deleted = await formationService.deleteFormations(ids);

      await AuditService.log({
        userId: req.user.id,
        action: 'formation.bulkDelete',
        module: 'formation',
        resource: 'Formation',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        result: `DELETED_${deleted}`,
        metadata: { ids, count: deleted },
      });

      res.json({ success: true, message: `${deleted} formation(s) supprimée(s)`, data: { deleted } });
    } catch (error) {
      next(error);
    }
  }

  // Inscription publique à une formation
  static async registerCandidate(req, res, next) {
    try {
      const { name, email, phone, motivation } = req.body;
      const formationId = req.params.id;
      const userId = req.user ? req.user.id : null;

      const result = await formationService.registerCandidate({
        formationId,
        name,
        email,
        phone,
        motivation,
        userId,
      });

      res.status(201).json({
        success: true,
        message: 'Votre inscription a été validée avec succès ! Un email de confirmation vient de vous être envoyé.',
        data: result.registration,
      });
    } catch (error) {
      next(error);
    }
  }

  // Liste des inscrits d'une formation (Espace Admin)
  static async getRegistrations(req, res, next) {
    try {
      const result = await formationService.getRegistrations(req.params.id, req.query);
      res.json({
        success: true,
        data: result.registrations,
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        formation: {
          id: result.formation.id,
          title: result.formation.title,
          category: result.formation.category,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  // Mise à jour du statut d'une inscription (Espace Admin)
  // ----- Alerte « prochaine session » -----
  static async subscribeAlert(req, res, next) {
    try {
      const data = await FormationAlertService.subscribe(req.body.email);
      res.json({ success: true, message: data.status === 'ALREADY' ? 'Vous êtes déjà inscrit(e) à cette alerte.' : 'Vérifiez votre boîte mail : un lien vous permet de confirmer votre alerte.', data });
    } catch (error) {
      next(error);
    }
  }

  static async confirmAlert(req, res, next) {
    try {
      res.json({ success: true, message: 'Alerte confirmée : vous serez prévenu(e) par e-mail à la prochaine session.', data: await FormationAlertService.confirm(req.body.token) });
    } catch (error) {
      next(error);
    }
  }

  static async unsubscribeAlert(req, res, next) {
    try {
      res.json({ success: true, message: "C'est noté : vous ne recevrez plus d'alerte.", data: await FormationAlertService.unsubscribe(req.body.token) });
    } catch (error) {
      next(error);
    }
  }

  static async alertCounts(req, res, next) {
    try {
      res.json({ success: true, data: await FormationAlertService.counts() });
    } catch (error) {
      next(error);
    }
  }

  // Ouvre ou ferme les inscriptions d'une formation
  static async setRegistrationOpen(req, res, next) {
    try {
      const result = await formationService.setRegistrationOpen(req.params.id, req.body.open);
      // Réouverture d'une formation alors que les inscriptions générales sont ouvertes : on prévient les personnes en attente
      if (result.registrationOpen && result.wasClosed && await SettingsService.formationRegistrationsOpen()) {
        await FormationAlertService.markOpening();
        await FormationAlertService.sendPending().catch(() => {});
      }
      await AuditService.log({
        userId: req.user.id,
        action: result.registrationOpen ? 'formation.registrations_opened' : 'formation.registrations_closed',
        module: 'formation',
        resource: 'Formation',
        resourceId: result.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        metadata: { title: result.title },
      });
      res.json({ success: true, message: result.registrationOpen ? 'Inscriptions ouvertes' : 'Inscriptions fermées', data: result });
    } catch (error) {
      next(error);
    }
  }

  // Interrupteur général des inscriptions aux formations
  static async setGlobalRegistrationsOpen(req, res, next) {
    try {
      const wasOpen = await SettingsService.formationRegistrationsOpen();
      const open = await SettingsService.setFormationRegistrationsOpen(req.body.open);
      // Les inscriptions rouvrent : les personnes qui attendaient la prochaine session sont prévenues
      if (open && !wasOpen) {
        await FormationAlertService.markOpening();
        await FormationAlertService.sendPending().catch(() => {});
      }
      await AuditService.log({
        userId: req.user.id,
        action: open ? 'formation.registrations_all_opened' : 'formation.registrations_all_closed',
        module: 'formation',
        resource: 'Setting',
        resourceId: 'formations.registrationsOpen',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        metadata: { open },
      });
      res.json({ success: true, message: open ? 'Inscriptions aux formations ouvertes' : 'Inscriptions aux formations fermées', data: { open } });
    } catch (error) {
      next(error);
    }
  }

  static async updateRegistrationStatus(req, res, next) {
    try {
      const { status } = req.body;
      const result = await formationService.updateRegistrationStatus(req.params.registrationId, status);
      res.json({
        success: true,
        message: 'Statut de l\'inscription mis à jour',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  // Démarrer la session de visioconférence (Formateur / Admin)
  static async startVisioSession(req, res, next) {
    try {
      const { scheduledAt } = req.body || {};
      const result = await formationService.startVisioSession(req.params.id, {
        user: req.user,
        scheduledAt,
      });
      res.json({
        success: true,
        message: 'Session de visioconférence initialisée avec succès !',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  // Clôturer la session de visioconférence
  static async stopVisioSession(req, res, next) {
    try {
      const result = await formationService.stopVisioSession(req.params.id);
      res.json({
        success: true,
        message: 'Session de visioconférence clôturée.',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  // Rejoindre la salle intégrée (JaaS) : jeton personnel
  static async joinVisio(req, res, next) {
    try {
      const result = await formationService.joinVisio(req.params.id, { user: req.user, name: req.body?.name });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  // Obtenir les informations de la salle de visioconférence
  static async getVisioSession(req, res, next) {
    try {
      const result = await formationService.getVisioSession(req.params.id, {
        user: req.user,
      });
      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = FormationController;
