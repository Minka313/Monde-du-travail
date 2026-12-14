const crypto = require('crypto');
const prisma = require('../config/database');
const { BadRequestError } = require('../utils/errors');
const EmailService = require('./emailService');
const logger = require('../utils/logger');

/**
 * Alerte « prochaine session » : sans compte, l'adresse est confirmée par un lien (double confirmation).
 * À la réouverture des inscriptions, les personnes confirmées reçoivent UN e-mail, avec un lien pour se désinscrire.
 * Plafond d'envois par passage (offre gratuite Resend : 100 e-mails par jour) : le reste part au passage horaire suivant.
 */
const CONFIRM_THROTTLE_MS = 2 * 60 * 1000;
const MAX_PER_RUN = 40;
const baseUrl = () => (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');

class FormationAlertService {
  static async subscribe(email) {
    const address = String(email || '').trim().toLowerCase();
    let alert = await prisma.formationAlert.findUnique({ where: { email: address } });
    if (alert?.confirmedAt) return { status: 'ALREADY' };
    if (alert?.confirmSentAt && Date.now() - alert.confirmSentAt < CONFIRM_THROTTLE_MS) return { status: 'PENDING' };
    if (!alert) alert = await prisma.formationAlert.create({ data: { email: address, token: crypto.randomBytes(24).toString('hex') } });
    await EmailService.notifyFormationAlertConfirm({ to: address, confirmUrl: `${baseUrl()}/formations?alerte_confirmer=${alert.token}` });
    await prisma.formationAlert.update({ where: { id: alert.id }, data: { confirmSentAt: new Date() } });
    return { status: 'PENDING' };
  }

  static async findByToken(token) {
    const alert = typeof token === 'string' && /^[a-f0-9]{48}$/.test(token) ? await prisma.formationAlert.findUnique({ where: { token } }) : null;
    if (!alert) throw new BadRequestError('Lien invalide ou déjà utilisé');
    return alert;
  }

  static async confirm(token) {
    const alert = await this.findByToken(token);
    if (!alert.confirmedAt) await prisma.formationAlert.update({ where: { id: alert.id }, data: { confirmedAt: new Date() } });
    return { ok: true };
  }

  static async unsubscribe(token) {
    const alert = await this.findByToken(token);
    await prisma.formationAlert.delete({ where: { id: alert.id } });
    return { ok: true };
  }

  /** Les inscriptions rouvrent : toutes les personnes confirmées sont à prévenir */
  static async markOpening() {
    const { count } = await prisma.formationAlert.updateMany({ where: { confirmedAt: { not: null } }, data: { pendingNotify: true } });
    return count;
  }

  /** Envoie les e-mails en attente (par lots) */
  static async sendPending() {
    const pending = await prisma.formationAlert.findMany({ where: { pendingNotify: true, confirmedAt: { not: null } }, orderBy: { createdAt: 'asc' }, take: MAX_PER_RUN });
    let sent = 0;
    for (const alert of pending) {
      const result = await EmailService.notifyFormationOpening({
        to: alert.email,
        url: `${baseUrl()}/formations`,
        unsubscribeUrl: `${baseUrl()}/formations?alerte_arreter=${alert.token}`,
      });
      if (!result?.success) { logger.warn('Alerte formation non envoyée', { alertId: alert.id, error: result?.error }); continue; }
      sent += 1;
      await prisma.formationAlert.update({ where: { id: alert.id }, data: { pendingNotify: false, notifiedAt: new Date() } });
    }
    return { pending: pending.length, sent };
  }

  static async counts() {
    const [confirmed, waiting] = await Promise.all([
      prisma.formationAlert.count({ where: { confirmedAt: { not: null } } }),
      prisma.formationAlert.count({ where: { confirmedAt: null } }),
    ]);
    return { confirmed, waiting };
  }
}

module.exports = FormationAlertService;
