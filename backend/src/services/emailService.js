const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

function maskEmail(email) {
  const [name = '', domain = ''] = String(email).split('@');
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}

class EmailService {
  static getEmailConfig() {
    return {
      resendApiKey: process.env.RESEND_API_KEY || null,
      from: process.env.EMAIL_FROM || 'Le Monde du Travail <onboarding@resend.dev>',
      // Les réponses des destinataires arrivent dans la boîte de l'organisation
      replyTo: process.env.EMAIL_REPLY_TO || 'lemondedutravailsen@gmail.com',
      adminEmail: process.env.ULTRA_ADMIN_EMAIL || process.env.DEFAULT_ADMIN_EMAIL || 'admin@mondedutravail.com',
    };
  }

  // Chaque envoi est noté (destinataire masqué, sujet, résultat) : visible dans l'admin,
  // onglet « Profils visiteurs », sans passer par la plateforme Resend
  static async sendMail(message) {
    const result = await this.deliver(message);
    try {
      const recipients = (Array.isArray(message.to) ? message.to : String(message.to || '').split(','))
        .map((e) => e.trim()).filter(Boolean);
      await require('./auditService').log({
        action: result.success ? 'email.sent' : 'email.failed',
        module: 'Email',
        resource: 'Email',
        metadata: { to: recipients.map(maskEmail), subject: String(message.subject || '').slice(0, 200), mode: result.mode || null, error: result.error || null },
        result: result.success ? 'SUCCESS' : 'FAILURE',
      });
    } catch (_) { /* le journal ne doit jamais bloquer un envoi */ }
    return result;
  }

  static async deliver({ to, subject, html, text }) {
    const config = this.getEmailConfig();
    const timestamp = new Date().toISOString();
    const messageId = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

    const recipients = Array.isArray(to)
      ? to
      : (to ? to.split(',').map(e => e.trim()).filter(Boolean) : []);
    const cleanText = text || html.replace(/<[^>]+>/g, '');

    // 1. Envoi réel via l'API Resend si la clé d'API est configurée
    if (config.resendApiKey) {
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${config.resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: config.from,
            to: recipients,
            reply_to: config.replyTo,
            subject,
            html,
            text: cleanText,
          }),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          logger.warn('Erreur de distribution renvoyée par l\'API Resend', {
            status: response.status,
            error: data,
            to: recipients,
            subject,
          });
          return {
            success: false,
            error: data.message || 'Erreur API Resend',
            status: response.status,
          };
        }

        logger.info('Email distribué avec succès via Resend', {
          id: data.id,
          to: recipients,
          subject,
        });

        return {
          success: true,
          messageId: data.id,
          mode: 'resend',
        };
      } catch (err) {
        logger.error('Exception réseau lors de la communication avec Resend', {
          error: err.message,
          to: recipients,
          subject,
        });
        return {
          success: false,
          error: err.message,
        };
      }
    }

    // 2. Mode simulation / Sandbox (fallback si aucune clé RESEND_API_KEY n'est configurée)
    const emailRecord = {
      messageId,
      timestamp,
      from: config.from,
      to: recipients,
      subject,
      text: cleanText,
      html,
    };

    const logDir = path.resolve(__dirname, '../../logs');
    try {
      if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, { recursive: true });
      }
      const logFile = path.join(logDir, 'sent_emails.log');
      fs.appendFileSync(logFile, JSON.stringify(emailRecord) + '\n', 'utf8');
    } catch (err) {
      // Ignoré silencieusement en environnement Serverless (système de fichiers en lecture seule)
    }

    logger.info('Notification email simulée (Sandbox - RESEND_API_KEY manquante)', {
      messageId,
      to: recipients,
      subject,
      mode: 'sandbox',
    });

    return {
      success: true,
      messageId,
      mode: 'sandbox',
    };
  }

  static async notifyApproval({ to, recipientName, resourceType, title, reviewerName, comment }) {
    const subject = `[Approuvé] Votre proposition « ${title} » a été validée`;
    const html = `
      <div style="font-family:sans-serif;max-width:600px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:8px;">
        <h2 style="color:#10b981;margin-top:0;">Proposition validée et publiée !</h2>
        <p>Bonjour <strong>${recipientName || 'Collaborateur'}</strong>,</p>
        <p>Votre proposition relative à <strong>${resourceType} : « ${title} »</strong> a été officiellement approuvée par l'administration (${reviewerName || 'Ultra Admin'}).</p>
        ${comment ? `<div style="background:#f8fafc;padding:12px;border-left:4px solid #10b981;margin:15px 0;"><strong>Commentaire :</strong> ${comment}</div>` : ''}
        <p>Le contenu est désormais en ligne et consultable sur la plateforme publique.</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">
        <p style="font-size:12px;color:#64748b;">Plateforme « Le Monde du Travail » — Système de validation automatisé.</p>
      </div>
    `;
    return this.sendMail({ to, subject, html });
  }

  static async notifyRejection({ to, recipientName, resourceType, title, reviewerName, reason }) {
    const subject = `[Révision requise] Votre proposition « ${title} »`;
    const html = `
      <div style="font-family:sans-serif;max-width:600px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:8px;">
        <h2 style="color:#ef4444;margin-top:0;">Proposition non retenue</h2>
        <p>Bonjour <strong>${recipientName || 'Collaborateur'}</strong>,</p>
        <p>Votre proposition relative à <strong>${resourceType} : « ${title} »</strong> a été examinée par ${reviewerName || 'l\'administration'}.</p>
        <div style="background:#fef2f2;padding:12px;border-left:4px solid #ef4444;margin:15px 0;">
          <strong>Motif de révision / refus :</strong><br>
          ${reason || 'Certains critères de qualité ou de conformité nécessitent des ajustements.'}
        </div>
        <p>Vous pouvez modifier votre contenu depuis votre espace de travail et soumettre une nouvelle version pour relecture.</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">
        <p style="font-size:12px;color:#64748b;">Plateforme « Le Monde du Travail » — Système de validation automatisé.</p>
      </div>
    `;
    return this.sendMail({ to, subject, html });
  }

  static async notifyAdminAccountCreated({ to, recipientName, role, temporaryPassword, loginUrl }) {
    const subject = `[Accès Collaborateur] Votre compte administrateur sur Le Monde du Travail`;
    const html = `
      <div style="font-family:sans-serif;max-width:600px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:8px;">
        <h2 style="color:#4f46e5;margin-top:0;">Bienvenue dans l'équipe d'administration</h2>
        <p>Bonjour <strong>${recipientName}</strong>,</p>
        <p>Un compte d'administration avec le rôle <strong>${role}</strong> a été créé pour vous par l'Ultra Administrateur.</p>
        <div style="background:#f8fafc;padding:12px;border-left:4px solid #4f46e5;margin:15px 0;">
          <p style="margin:4px 0;"><strong>Identifiant :</strong> ${to}</p>
          <p style="margin:4px 0;"><strong>Mot de passe temporaire :</strong> <code>${temporaryPassword}</code></p>
          <p style="margin:4px 0;"><strong>Accès au back-office :</strong> <a href="${loginUrl || 'http://localhost:3000/admin-frontend/login.html'}">${loginUrl || 'Connexion Administration'}</a></p>
        </div>
        <p>Lors de votre première connexion, il vous est fortement conseillé de modifier votre mot de passe depuis vos paramètres.</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">
        <p style="font-size:12px;color:#64748b;">Plateforme « Le Monde du Travail » — Demain se prépare aujourd'hui !</p>
      </div>
    `;
    return this.sendMail({ to, subject, html });
  }

  // 1. Notification envoyée à l'administrateur lorsqu'un nouvel utilisateur soumet une demande d'adhésion
  static async notifyAdminNewMembership({ candidateName, candidateEmail, motivation, createdAt, adminUrl }) {
    const adminEmail = process.env.ULTRA_ADMIN_EMAIL || process.env.DEFAULT_ADMIN_EMAIL || 'admin@mondedutravail.com';
    const subject = `[Nouvelle Adhésion] Candidature de ${candidateName} en attente d'examen`;
    const dateStr = createdAt ? new Date(createdAt).toLocaleString('fr-FR', {
      day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }) : new Date().toLocaleString('fr-FR');
    const baseUrl = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
    const targetUrl = adminUrl || `${baseUrl}/admin-frontend/index.html#approvals`;

    const motivationText = motivation && motivation.trim().length > 0
      ? motivation.replace(/</g, '&lt;').replace(/>/g, '&gt;')
      : '(Aucune lettre de motivation rédigée par le candidat)';

    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 15px rgba(0,0,0,0.05);">
          <div style="background:linear-gradient(135deg, #0f172a 0%, #1e293b 100%);padding:25px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.35rem;letter-spacing:0.5px;">LE MONDE DU TRAVAIL</h1>
            <p style="color:#94a3b8;margin:5px 0 0;font-size:0.85rem;">Administration & Gouvernance du Club</p>
          </div>

          <div style="padding:28px 24px;">
            <div style="display:inline-block;padding:4px 12px;background:#fef3c7;color:#92400e;border-radius:9999px;font-size:0.75rem;font-weight:700;text-transform:uppercase;margin-bottom:15px;">
              ⚡ Nouvelle Candidature Reçue
            </div>

            <h2 style="color:#0f172a;margin:0 0 12px;font-size:1.2rem;">Une nouvelle personne souhaite rejoindre le club</h2>
            <p style="color:#475569;font-size:0.95rem;line-height:1.5;margin:0 0 18px;">
              Un nouvel utilisateur vient de finaliser son inscription sur la plateforme et a déposé son dossier d'adhésion.
            </p>

            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin-bottom:20px;">
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>👤 Candidat :</strong> ${candidateName}</p>
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>✉️ Email :</strong> ${candidateEmail}</p>
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>📅 Date de soumission :</strong> ${dateStr}</p>
            </div>

            <div style="background:#fffbeb;border-left:4px solid #f59e0b;padding:15px;border-radius:6px;margin-bottom:24px;">
              <h4 style="margin:0 0 8px;color:#92400e;font-size:0.95rem;">🎯 Ce qui le pousse à vouloir intégrer le club :</h4>
              <p style="margin:0;color:#1e293b;font-style:italic;font-size:0.92rem;line-height:1.6;">
                « ${motivationText} »
              </p>
            </div>

            <div style="text-align:center;margin:28px 0 10px;">
              <a href="${targetUrl}" style="background:#0284c7;color:#ffffff;padding:12px 26px;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block;box-shadow:0 3px 8px rgba(2,132,199,0.3);">
                Examiner le dossier dans l'espace admin &rarr;
              </a>
            </div>
          </div>

          <div style="background:#f8fafc;padding:15px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.75rem;color:#94a3b8;">
            Notification système automatique réservée aux administrateurs de la plateforme.
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to: adminEmail, subject, html });
  }

  // 2. Accusé de réception envoyé au candidat dès son inscription
  static async notifyCandidateMembershipSubmitted({ to, candidateName }) {
    const subject = `Votre demande d'adhésion au club Le Monde du Travail a bien été reçue ✉️`;
    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 15px rgba(0,0,0,0.05);">
          <div style="background:linear-gradient(135deg, #0284c7 0%, #0369a1 100%);padding:30px 20px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.4rem;letter-spacing:0.5px;">LE MONDE DU TRAVAIL</h1>
            <p style="color:#e0f2fe;margin:6px 0 0;font-size:0.9rem;">Orientation &bull; Réseau &bull; Excellence Professionnelle</p>
          </div>

          <div style="padding:28px 24px;">
            <h2 style="color:#0f172a;margin:0 0 12px;font-size:1.25rem;">Bonjour ${candidateName || ''},</h2>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 16px;">
              Nous avons bien reçu votre demande d'adhésion au club <strong>Le Monde du Travail</strong> et nous vous remercions vivement pour votre intérêt !
            </p>

            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:18px;margin-bottom:20px;">
              <h4 style="margin:0 0 8px;color:#166534;font-size:0.95rem;">
                ⏳ Que se passe-t-il maintenant ?
              </h4>
              <p style="margin:0;color:#15803d;font-size:0.9rem;line-height:1.5;">
                Votre dossier et votre lettre de motivation sont actuellement en cours d'examen par notre équipe d'administration. Chaque candidature est étudiée afin de garantir la qualité et l'engagement des membres de notre communauté.
              </p>
            </div>

            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 20px;">
              <strong>📬 Vous serez notifié(e) directement par email</strong> dès que votre demande aura été traitée par un administrateur. Vous recevrez alors votre message officiel de bienvenue ainsi que toutes les instructions pour accéder pleinement à votre espace membre.
            </p>

            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;font-size:0.85rem;color:#64748b;">
              <span style="display:block;margin-bottom:4px;"><strong>Identifiant de connexion :</strong> ${to}</span>
              <span><strong>Statut du compte :</strong> En attente d'approbation</span>
            </div>
          </div>

          <div style="background:#f8fafc;padding:18px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.8rem;color:#94a3b8;">
            Le Monde du Travail &bull; Demain se prépare aujourd'hui.<br>
            Pour toute question, contactez-nous à <a href="mailto:contact@lemondedutravail.com" style="color:#0284c7;text-decoration:none;">contact@lemondedutravail.com</a>
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to, subject, html });
  }

  // 3. Email d'acceptation avec Mot de Bienvenue officiel de l'administrateur
  static async notifyCandidateMembershipApproved({ to, candidateName, welcomeMessage, loginUrl }) {
    const subject = `🎉 Félicitations ! Votre adhésion au club Le Monde du Travail est validée`;
    const baseUrl = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
    const targetUrl = loginUrl || `${baseUrl}/frontend/login.html`;
    const defaultWelcome = "C'est un réel plaisir de vous accueillir parmi nous ! Vos motivations et votre dynamisme correspondent parfaitement aux valeurs d'excellence, de partage d'expérience et d'entraide de notre club. Nous avons hâte de découvrir vos contributions et de vous accompagner dans votre parcours professionnel. Bienvenue dans la grande famille du Monde du Travail !";
    const welcomeText = (welcomeMessage && welcomeMessage.trim().length > 0 ? welcomeMessage : defaultWelcome)
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 15px rgba(0,0,0,0.05);">
          <div style="background:linear-gradient(135deg, #10b981 0%, #047857 100%);padding:30px 20px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.45rem;letter-spacing:0.5px;">BIENVENUE AU CLUB !</h1>
            <p style="color:#d1fae5;margin:6px 0 0;font-size:0.92rem;">Votre adhésion a été officiellement approuvée 🎉</p>
          </div>

          <div style="padding:28px 24px;">
            <h2 style="color:#0f172a;margin:0 0 14px;font-size:1.25rem;">Félicitations ${candidateName || ''},</h2>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 18px;">
              Nous avons le grand plaisir de vous annoncer que votre candidature d'adhésion au club <strong>Le Monde du Travail</strong> a été validée par notre équipe ! Votre compte membre est désormais <strong>pleinement actif</strong>.
            </p>

            <!-- MOT DE BIENVENUE DE L'ADMINISTRATEUR -->
            <div style="background:linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%);border:1px solid #86efac;border-left:5px solid #10b981;border-radius:10px;padding:18px;margin-bottom:24px;">
              <h3 style="margin:0 0 8px;color:#14532d;font-size:1rem;">
                💬 Le Mot de Bienvenue de l'Administrateur
              </h3>
              <p style="margin:0;color:#166534;font-size:0.95rem;line-height:1.6;font-style:italic;">
                « ${welcomeText} »
              </p>
              <div style="margin-top:10px;text-align:right;font-size:0.82rem;font-weight:700;color:#15803d;">
                — L'Équipe d'Administration
              </div>
            </div>

            <h3 style="color:#0f172a;font-size:1.05rem;margin:0 0 12px;">Ce qui vous attend sur la plateforme :</h3>
            <ul style="color:#475569;font-size:0.92rem;line-height:1.6;padding-left:20px;margin:0 0 24px;">
              <li><strong>📚 Formations & Certifications :</strong> Participez aux sessions pratiques et ateliers.</li>
              <li><strong>💼 Fiches Métiers & Réalités terrain :</strong> Explorez les secteurs porteurs et compétences clés.</li>
              <li><strong>💬 Forum Communautaire :</strong> Échangez avec vos pairs et posez vos questions.</li>
              <li><strong>🎓 Collège des Mentors & Experts :</strong> Bénéficiez des retours d'expérience des professionnels.</li>
            </ul>

            <div style="text-align:center;margin:30px 0 10px;">
              <a href="${targetUrl}" style="background:#10b981;color:#ffffff;padding:13px 30px;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block;box-shadow:0 3px 10px rgba(16,185,129,0.35);font-size:1rem;">
                Accéder à mon espace membre &rarr;
              </a>
            </div>
          </div>

          <div style="background:#f8fafc;padding:18px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.8rem;color:#94a3b8;">
            Le Monde du Travail &bull; Demain se prépare aujourd'hui.<br>
            Identifiant : ${to}
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to, subject, html });
  }

  // 4. Email en cas de refus avec motif bienveillant
  static async notifyCandidateMembershipRejected({ to, candidateName, reason }) {
    const subject = `Concernant votre demande d'adhésion au club Le Monde du Travail`;
    const defaultReason = "Les places pour notre actuelle promotion sont limitées afin de garantir un accompagnement de qualité. Nous vous encourageons à renouveler votre candidature lors de notre prochaine session d'ouverture ou à participer à nos conférences publiques.";
    const reasonText = (reason && reason.trim().length > 0 ? reason : defaultReason)
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 15px rgba(0,0,0,0.05);">
          <div style="background:linear-gradient(135deg, #334155 0%, #1e293b 100%);padding:26px 20px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.35rem;letter-spacing:0.5px;">LE MONDE DU TRAVAIL</h1>
            <p style="color:#94a3b8;margin:5px 0 0;font-size:0.85rem;">Information relative à votre candidature</p>
          </div>

          <div style="padding:28px 24px;">
            <h2 style="color:#0f172a;margin:0 0 12px;font-size:1.2rem;">Bonjour ${candidateName || ''},</h2>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 16px;">
              Nous vous remercions sincèrement pour l'intérêt que vous portez au club <strong>Le Monde du Travail</strong> et pour avoir pris le temps de nous transmettre votre dossier.
            </p>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 18px;">
              Après un examen attentif de l'ensemble des candidatures pour cette cohorte, nous avons le regret de vous informer que votre demande d'adhésion n'a pas pu être retenue pour le moment.
            </p>

            <div style="background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #ef4444;border-radius:8px;padding:15px;margin-bottom:20px;">
              <h4 style="margin:0 0 6px;color:#991b1b;font-size:0.92rem;">Message de l'équipe d'admission :</h4>
              <p style="margin:0;color:#7f1d1d;font-size:0.9rem;line-height:1.5;">
                « ${reasonText} »
              </p>
            </div>

            <p style="color:#475569;font-size:0.92rem;line-height:1.5;margin:0;">
              Nos événements publics restent ouverts et nous vous souhaitons une pleine réussite dans vos projets professionnels.
            </p>
          </div>

          <div style="background:#f8fafc;padding:15px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.78rem;color:#94a3b8;">
            Le Monde du Travail &bull; contact@lemondedutravail.com
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to, subject, html });
  }

  // 5. Email de réinitialisation de mot de passe (Forgot Password)
  static async notifyPasswordReset({ to, recipientName, resetUrl }) {
    const subject = `Réinitialisation de votre mot de passe 🔒 — Le Monde du Travail`;
    const baseUrl = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
    const targetUrl = resetUrl || `${baseUrl}/frontend/login.html`;

    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 15px rgba(0,0,0,0.05);">
          <div style="background:linear-gradient(135deg, #0f172a 0%, #1e293b 100%);padding:28px 20px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.35rem;letter-spacing:0.5px;">LE MONDE DU TRAVAIL</h1>
            <p style="color:#94a3b8;margin:5px 0 0;font-size:0.85rem;">Sécurité & Protection du Compte</p>
          </div>

          <div style="padding:28px 24px;">
            <h2 style="color:#0f172a;margin:0 0 12px;font-size:1.25rem;">Bonjour ${recipientName || ''},</h2>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 18px;">
              Une demande de réinitialisation de mot de passe a été initiée pour votre compte sur la plateforme <strong>Le Monde du Travail</strong>.
            </p>

            <div style="background:#f0f9ff;border:1px solid #bae6fd;border-left:4px solid #0284c7;border-radius:8px;padding:16px;margin-bottom:24px;">
              <p style="margin:0;color:#0369a1;font-size:0.92rem;line-height:1.5;">
                Pour définir un nouveau mot de passe et déverrouiller votre espace membre, veuillez cliquer sur le bouton ci-dessous :
              </p>
            </div>

            <div style="text-align:center;margin:32px 0 24px;">
              <a href="${targetUrl}" style="background:#0284c7;color:#ffffff;padding:14px 32px;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block;box-shadow:0 4px 12px rgba(2,132,199,0.35);font-size:1rem;">
                Réinitialiser mon mot de passe &rarr;
              </a>
            </div>

            <div style="background:#fffbeb;border:1px solid #fef3c7;border-radius:8px;padding:14px;font-size:0.85rem;color:#92400e;margin-bottom:20px;">
              ⏳ <strong>Attention :</strong> Ce lien sécurisé est à usage unique et expire automatiquement dans <strong>15 minutes</strong>.
            </div>

            <p style="color:#64748b;font-size:0.85rem;line-height:1.5;margin:0 0 12px;">
              Si le bouton ne fonctionne pas, copiez et collez ce lien directement dans votre navigateur :<br>
              <a href="${targetUrl}" style="color:#0284c7;word-break:break-all;font-size:0.82rem;">${targetUrl}</a>
            </p>

            <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">

            <p style="color:#94a3b8;font-size:0.82rem;line-height:1.5;margin:0;">
              🛡️ <em>Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet email. Votre mot de passe actuel reste inchangé et votre compte est en sécurité.</em>
            </p>
          </div>

          <div style="background:#f8fafc;padding:16px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.78rem;color:#94a3b8;">
            Le Monde du Travail &bull; Demain se prépare aujourd'hui.<br>
            Identifiant concerné : ${to}
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to, subject, html });
  }

  // 3. Confirmation d'inscription à une formation envoyée au participant
  static async notifyFormationRegistrationConfirmation({ to, candidateName, formationTitle, formationLocation, formationDuration, startDate }) {
    const subject = `Confirmation de votre réservation : ${formationTitle} 🎓`;
    const dateFormatted = startDate ? new Date(startDate).toLocaleDateString('fr-FR', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    }) : 'Prochaine session annoncée très prochainement';
    const locationStr = formationLocation || 'Dakar / En ligne (lien envoyé avant la session)';
    const durationStr = formationDuration || 'Programme intensif';

    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 15px rgba(0,0,0,0.05);">
          <div style="background:linear-gradient(135deg, #0284c7 0%, #0369a1 100%);padding:30px 20px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.4rem;letter-spacing:0.5px;">LE MONDE DU TRAVAIL</h1>
            <p style="color:#e0f2fe;margin:6px 0 0;font-size:0.9rem;">Formations &bull; Ateliers Pratiques &bull; Soft Skills</p>
          </div>

          <div style="padding:28px 24px;">
            <div style="display:inline-block;padding:4px 12px;background:#dcfce7;color:#166534;border-radius:9999px;font-size:0.75rem;font-weight:700;text-transform:uppercase;margin-bottom:15px;">
              ✅ Inscription Validée
            </div>

            <h2 style="color:#0f172a;margin:0 0 12px;font-size:1.25rem;">Félicitations ${candidateName || ''} !</h2>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 16px;">
              Votre place pour la session <strong>« ${formationTitle} »</strong> est bien réservée. Notre équipe pédagogique prépare déjà les supports d'immersion pour cette masterclass.
            </p>

            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:18px;margin-bottom:20px;">
              <h3 style="margin:0 0 10px;color:#0f172a;font-size:1rem;">📌 Récapitulatif de la session :</h3>
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>Formation :</strong> ${formationTitle}</p>
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>Lieu :</strong> 📍 ${locationStr}</p>
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>Durée :</strong> ⏱️ ${durationStr}</p>
              <p style="margin:4px 0;color:#334155;font-size:0.9rem;"><strong>Date :</strong> 🗓️ ${dateFormatted}</p>
            </div>

            <div style="background:#eff6ff;border-left:4px solid #0284c7;padding:14px;border-radius:6px;margin-bottom:20px;">
              <h4 style="margin:0 0 6px;color:#1e40af;font-size:0.92rem;">💡 Conseils pour tirer le meilleur de cet atelier :</h4>
              <ul style="margin:0;padding-left:18px;color:#334155;font-size:0.88rem;line-height:1.5;">
                <li>Préparez un carnet de notes et vos questions précises.</li>
                <li>Connectez-vous 10 minutes avant si la session se déroule en visioconférence.</li>
                <li>N'hésitez pas à échanger avec les autres participants sur notre forum communautaire.</li>
              </ul>
            </div>

            <div style="text-align:center;margin:28px 0 10px;">
              <a href="https://lemondedutravail.org/formations.html" style="background:#0284c7;color:#ffffff;padding:12px 28px;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block;box-shadow:0 3px 8px rgba(2,132,199,0.3);">
                Accéder au programme &rarr;
              </a>
            </div>
          </div>

          <div style="background:#f8fafc;padding:15px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.75rem;color:#94a3b8;">
            Le Monde du Travail &bull; Demain se prépare aujourd'hui !<br>
            Une question ? Contactez-nous à contact@mondedutravail.com
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to, subject, html });
  }

  // 4. Notification envoyée aux administrateurs lors d'une nouvelle inscription
  static async notifyAdminNewFormationRegistration({ candidateName, candidateEmail, candidatePhone, formationTitle, motivation, createdAt }) {
    const adminEmail = process.env.ULTRA_ADMIN_EMAIL || process.env.DEFAULT_ADMIN_EMAIL || 'admin@mondedutravail.com';
    const subject = `[Nouvelle Inscription Formation] ${candidateName} s'est inscrit à ${formationTitle}`;
    const dateStr = createdAt ? new Date(createdAt).toLocaleString('fr-FR') : new Date().toLocaleString('fr-FR');
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const baseUrl = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');

    const html = `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <div style="background:#0f172a;padding:20px;text-align:center;">
            <h2 style="color:#ffffff;margin:0;font-size:1.2rem;">LE MONDE DU TRAVAIL — SUIVI FORMATIONS</h2>
          </div>
          <div style="padding:24px;">
            <h3 style="color:#0f172a;margin-top:0;">Nouvelle inscription enregistrée</h3>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:16px 0;">
              <p style="margin:4px 0;"><strong>Formation :</strong> 🎓 ${esc(formationTitle)}</p>
              <p style="margin:4px 0;"><strong>Apprenant :</strong> 👤 ${esc(candidateName)}</p>
              <p style="margin:4px 0;"><strong>Email :</strong> ✉️ ${esc(candidateEmail)}</p>
              <p style="margin:4px 0;"><strong>Téléphone / WhatsApp :</strong> 📱 ${esc(candidatePhone || 'Non renseigné')}</p>
              <p style="margin:4px 0;"><strong>Date d'inscription :</strong> 🗓️ ${dateStr}</p>
              ${motivation ? `<p style="margin:8px 0 0;font-style:italic;color:#475569;">« ${esc(motivation)} »</p>` : ''}
            </div>
            <div style="text-align:center;margin-top:20px;">
              <a href="${baseUrl}/admin-frontend/index.html#formations" style="background:#0284c7;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block;">
                Gérer les formations dans l'admin &rarr;
              </a>
            </div>
          </div>
        </div>
      </div>
    `;

    return this.sendMail({ to: adminEmail, subject, html });
  }

  // Cadre commun des e-mails « Concours & opportunités »
  static opportunityMail({ heading, body, ctaLabel, ctaUrl, footer, kicker = 'Concours & opportunités' }) {
    return `
      <div style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,sans-serif;">
        <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <div style="background:linear-gradient(135deg, #0f2b46 0%, #1a3f5f 100%);padding:24px 20px;text-align:center;">
            <h1 style="color:#ffffff;margin:0;font-size:1.25rem;letter-spacing:0.5px;">LE MONDE DU TRAVAIL</h1>
            <p style="color:#f5a623;margin:5px 0 0;font-size:0.85rem;">${kicker}</p>
          </div>
          <div style="padding:26px 24px;">
            <h2 style="color:#0f172a;margin:0 0 12px;font-size:1.2rem;">${heading}</h2>
            ${body}
            ${ctaUrl ? `<div style="text-align:center;margin:26px 0 18px;">
              <a href="${ctaUrl}" style="background:#0f2b46;color:#ffffff;padding:13px 28px;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block;">${ctaLabel}</a>
            </div>` : ''}
          </div>
          <div style="background:#f8fafc;padding:14px 16px;text-align:center;border-top:1px solid #e2e8f0;font-size:0.78rem;color:#64748b;line-height:1.5;">${footer}</div>
        </div>
      </div>`;
  }

  static async notifyOpportunityAlertConfirm({ to, title, confirmUrl }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = this.opportunityMail({
      heading: 'Confirmez votre alerte 🔔',
      body: `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0;">Vous avez demandé à être prévenu(e) pour <strong>${esc(title)}</strong> : ouverture des candidatures, rappels avant la date limite et nouvelle session. Cliquez sur le bouton pour confirmer votre adresse.</p>`,
      ctaLabel: 'Confirmer mon alerte',
      ctaUrl: confirmUrl,
      footer: "Vous n'avez rien demandé ? Ignorez simplement cet e-mail : aucune alerte ne sera envoyée.",
    });
    return this.sendMail({ to, subject: `Confirmez votre alerte : ${title}`, html });
  }

  static async notifyOpportunityAlert({ to, kind, opportunity, url, unsubscribeUrl }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const fr = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const daysLeft = opportunity.deadline ? Math.max(1, Math.ceil((new Date(opportunity.deadline) - Date.now()) / 86400000)) : null;
    const texts = {
      D2: [`⏰ Dernier rappel : ${opportunity.title}`, `Plus que <strong>${daysLeft} jour(s)</strong> : la date limite est le <strong>${opportunity.deadline ? fr(opportunity.deadline) : ''}</strong>. Terminez votre dossier dès aujourd'hui.`],
      D7: [`📅 J-${daysLeft} : ${opportunity.title}`, `La date limite approche : <strong>${opportunity.deadline ? fr(opportunity.deadline) : ''}</strong>. Vérifiez les pièces demandées et préparez votre dossier.`],
      OPEN: [`🟢 Les candidatures sont ouvertes : ${opportunity.title}`, `Les candidatures ont ouvert${opportunity.openingDate ? ` le <strong>${fr(opportunity.openingDate)}</strong>` : ''}${opportunity.deadline ? `, jusqu'au <strong>${fr(opportunity.deadline)}</strong>` : ''}.`],
      SESSION: [`🔁 Nouvelle session : ${opportunity.title}`, "La nouvelle session de l'annonce que vous suiviez est publiée. Découvrez les dates et les conditions."],
    };
    const [subject, line] = texts[kind] || texts.SESSION;
    const html = this.opportunityMail({
      heading: esc(subject),
      body: `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 10px;">${esc(opportunity.organization)}</p><p style="color:#334155;font-size:0.95rem;line-height:1.6;margin:0;">${line}</p>
        <p style="color:#64748b;font-size:0.85rem;line-height:1.5;margin:14px 0 0;">Vérifiez toujours les informations sur le site officiel avant de candidater.</p>`,
      ctaLabel: "Voir l'annonce",
      ctaUrl: url,
      footer: `Vous recevez cet e-mail car vous suivez cette annonce sur lemondedutravail.org.<br><a href="${unsubscribeUrl}" style="color:#64748b;">Ne plus recevoir d'alertes pour cette annonce</a>`,
    });
    return this.sendMail({ to, subject, html });
  }

  static async notifyFormationAlertConfirm({ to, confirmUrl }) {
    const html = this.opportunityMail({
      kicker: 'Formations',
      heading: 'Confirmez votre alerte 🔔',
      body: '<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0;">Vous avez demandé à être prévenu(e) dès que les inscriptions aux formations du club rouvriront. Confirmez votre adresse pour recevoir l\'alerte.</p>',
      ctaLabel: 'Confirmer mon alerte',
      ctaUrl: confirmUrl,
      footer: "Vous n'avez rien demandé ? Ignorez simplement cet e-mail : aucune alerte ne sera envoyée.",
    });
    return this.sendMail({ to, subject: 'Confirmez votre alerte : prochaine session de formation', html });
  }

  static async notifyFormationOpening({ to, url, unsubscribeUrl }) {
    const html = this.opportunityMail({
      kicker: 'Formations',
      heading: 'Les inscriptions sont ouvertes 🟢',
      body: '<p style="color:#334155;font-size:0.95rem;line-height:1.6;margin:0;">Bonne nouvelle : les inscriptions aux formations du club viennent de rouvrir. Les places peuvent être limitées, ne tarde pas.</p>',
      ctaLabel: 'Voir les formations',
      ctaUrl: url,
      footer: `Vous recevez cet e-mail car vous avez demandé à être prévenu(e) de la prochaine session.<br><a href="${unsubscribeUrl}" style="color:#64748b;">Ne plus recevoir d'alerte</a>`,
    });
    return this.sendMail({ to, subject: 'Les inscriptions aux formations sont ouvertes', html });
  }

  static async notifyForumDigest({ to, firstName, topics = [], unanswered = 0, posts = [], meetings = [], groups = [] }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const base = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
    const h = (t) => `<p style="color:#0f2b46;font-size:0.8rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;margin:18px 0 8px;">${t}</p>`;
    const link = (href, label, sub) => `<li style="margin:0 0 10px;"><a href="${href}" style="color:#0f2b46;font-weight:700;text-decoration:none;">${esc(label)}</a>${sub ? `<br><span style="color:#64748b;font-size:0.85rem;">${esc(sub)}</span>` : ''}</li>`;
    const list = (items) => `<ul style="margin:0;padding-left:18px;">${items.join('')}</ul>`;
    const when = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar' });

    const sections = [];
    if (meetings.length || groups.length) {
      sections.push(h('À venir')
        + list([
          ...meetings.map((m) => link(`${base}/reunions`, m.title, when(m.at))),
          ...groups.map((g) => link(`${base}/groupes`, g.title, 'Groupe ouvert : des places sont disponibles')),
        ]));
    }
    if (topics.length) {
      sections.push(h('Au forum')
        + list(topics.map((t) => {
          const n = t.replyCount || 0;
          return link(`${base}/forum-topic?id=${encodeURIComponent(t.id)}`, t.title, t.isResolved || t.bestReplyId ? '✓ résolue' : `${n} réponse${n > 1 ? 's' : ''}`);
        })));
    }
    if (posts.length) {
      sections.push(h('Nouveaux articles') + list(posts.map((p) => link(`${base}/blog-post?slug=${encodeURIComponent(p.slug)}`, p.title))));
    }
    const help = unanswered
      ? `<p style="color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 12px;font-size:0.9rem;margin:16px 0 0;">🙋 ${unanswered} question${unanswered > 1 ? 's attendent' : ' attend'} encore une réponse : un coup de main ?</p>`
      : '';
    const html = this.opportunityMail({
      heading: `Bonjour ${esc(firstName || '')}, voici la semaine de la communauté 💬`,
      body: `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0;">Ce qui s'est passé et ce qui arrive, en un seul message.</p>${sections.join('')}${help}`,
      ctaLabel: 'Ouvrir la communauté',
      ctaUrl: `${base}/communaute`,
      footer: `Vous recevez ce résumé car vous l'avez demandé. Pour l'arrêter, décochez « Recevoir le résumé de la semaine » dans <a href="${base}/profile#communaute" style="color:#64748b;">Mon espace › Mon activité</a>.`,
    });
    return this.sendMail({ to, subject: 'Le résumé de la semaine · Le Monde du Travail', html });
  }

  static async notifyVisitorVerification({ to, firstName, url }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = this.opportunityMail({
      kicker: 'Votre compte',
      heading: `Bienvenue ${esc(firstName)} ! Confirmez votre adresse ✉️`,
      body: `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 10px;">Cliquez sur le bouton pour activer votre compte gratuit. Vous pourrez ensuite poser vos questions au forum, suivre des discussions et compléter votre profil d'orientation.</p>
        <p style="color:#64748b;font-size:0.85rem;line-height:1.5;margin:0;">Le lien est valable 48 heures. Envie d'aller plus loin ? Depuis « Mon espace », vous pourrez aussi demander à rejoindre le club (formations, mentorat).</p>`,
      ctaLabel: 'Activer mon compte',
      ctaUrl: url,
      footer: "Vous n'avez pas créé de compte ? Ignorez simplement cet e-mail : rien ne sera activé.",
    });
    return this.sendMail({ to, subject: 'Activez votre compte · Le Monde du Travail', html });
  }

  static async notifyMentorSessionReminder({ to, firstName, mentorName, when, where, topic, url }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = this.opportunityMail({
      kicker: 'Mentorat',
      heading: `${esc(firstName)}, votre séance de mentorat approche ⏰`,
      body: `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 12px;">Rendez-vous avec <strong>${esc(mentorName)}</strong> :</p>
        <p style="color:#0f2b46;font-size:1.05rem;font-weight:700;margin:0 0 6px;">${esc(when)}</p>
        <p style="color:#475569;font-size:0.95rem;margin:0 0 ${topic ? '6px' : '0'};">${esc(where)}</p>
        ${topic ? `<p style="color:#475569;font-size:0.95rem;margin:0;">Thème : ${esc(topic)}</p>` : ''}
        <p style="color:#64748b;font-size:0.85rem;line-height:1.5;margin:14px 0 0;">Préparez vos questions et prévenez votre mentor si vous ne pouvez pas venir.</p>`,
      ctaLabel: 'Voir ma séance',
      ctaUrl: url,
      footer: 'Vous recevez ce rappel car un mentor du club vous accompagne. Une question ? Écrivez à lemondedutravailsen@gmail.com.',
    });
    return this.sendMail({ to, subject: `Rappel : séance de mentorat ${when}`, html });
  }

  static async sendMentorInvitation({ to, name, message, invitedBy, link, expiresAt }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const until = new Date(expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const html = this.opportunityMail({
      kicker: 'Invitation',
      heading: `${name ? `${esc(name)}, ` : ''}le Monde du Travail vous invite à devenir mentor`,
      body: `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 10px;">${esc(invitedBy)} vous propose de rejoindre les mentors du club « Le Monde du Travail » : partager votre expérience avec des jeunes qui préparent leur orientation et leur entrée dans le monde professionnel, quelques heures par mois.</p>
        ${message ? `<p style="color:#0f2b46;font-size:0.95rem;line-height:1.6;margin:0 0 10px;padding:10px 14px;background:#fff6e0;border-left:3px solid #f5a623;border-radius:6px;">${esc(message).replace(/\n/g, '<br>')}</p>` : ''}
        <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0;">Il vous suffit de remplir le formulaire de votre page personnelle (3 minutes) : coordonnées, métier, domaines d'expertise et disponibilités. Le lien est valable jusqu'au ${until}.</p>
        <p style="color:#64748b;font-size:0.85rem;line-height:1.5;margin:12px 0 0;">Vos informations restent confidentielles : elles servent à examiner votre candidature puis à former les binômes, et rien n'est publié sans votre accord exprès.</p>`,
      ctaLabel: 'Remplir mes informations',
      ctaUrl: link,
      footer: 'Le Monde du Travail · WOW — « Demain se prépare aujourd’hui »',
    });
    return this.sendMail({ to, subject: 'Invitation à devenir mentor du club Le Monde du Travail', html });
  }

  static async notifyMentorDirectoryInvite({ to, firstName }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const base = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
    const p = (text, extra = '') => `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 10px;${extra}">${text}</p>`;
    const html = this.opportunityMail({
      kicker: 'Mentorat',
      heading: `Annuaire des mentors : votre décision`,
      body: `${p(`Bonjour ${esc(firstName)},`)}
        ${p("Le club tient un annuaire public où les jeunes peuvent découvrir ses mentors. <strong>Vos informations restent confidentielles : vous n'y figurez pas, et rien ne sera publié sans votre accord exprès.</strong> Ce message n'appelle aucune action de votre part : si vous ne souhaitez pas apparaître, il vous suffit de ne rien faire.")}
        ${p("Si vous y êtes favorable, vous pouvez l'indiquer dans l'onglet « Mon profil » de votre Espace mentor. Seraient alors visibles : votre nom, votre photo, votre métier, vos domaines, votre présentation, votre parcours, votre ville et vos langues. Votre adresse e-mail, votre téléphone et votre profil en ligne ne sont jamais publiés.")}
        <p style="color:#64748b;font-size:0.85rem;line-height:1.5;margin:0;">Votre accord peut être retiré à tout moment : vous disparaissez alors aussitôt de l'annuaire. Vous pouvez aussi y indiquer que vous ne souhaitez pas apparaître ; nous ne vous solliciterons plus à ce sujet.</p>`,
      ctaLabel: 'Consulter mon profil de mentor',
      ctaUrl: `${base}/mentor`,
      footer: 'Vous recevez ce message en tant que mentor du club. Une question ? Écrivez-nous à lemondedutravailsen@gmail.com.',
    });
    return this.sendMail({ to, subject: 'Annuaire des mentors : votre décision, en toute confidentialité', html });
  }

  /** Lettre d'excuses du président aux mentors (annuaire, tutoiement). Texte arrêté par la Présidence. */
  static async notifyMentorApology({ to }) {
    const p = (text) => `<p style="color:#334155;font-size:0.95rem;line-height:1.7;margin:0 0 14px;">${text}</p>`;
    const html = this.opportunityMail({
      kicker: 'Mentorat',
      heading: 'Nos excuses',
      body: `${p('Madame, Monsieur,')}
        ${p("Au nom du club Le Monde du Travail et en ma qualité de président, je tiens à vous présenter nos sincères excuses à la suite du courriel que vous avez récemment reçu au sujet de l'annuaire des mentors.")}
        ${p("Après relecture, nous reconnaissons que la formulation de ce message, notamment l'emploi du tutoiement, n'était pas appropriée dans une correspondance adressée à nos mentors. Nous regrettons ce manque de formalité et vous prions de bien vouloir nous en excuser.")}
        ${p("Nous souhaitons surtout lever toute ambiguïté concernant la confidentialité de vos informations. Le message relatif à l'annuaire avait uniquement pour objet de vous proposer, si vous le souhaitiez, une visibilité auprès des jeunes accompagnés par le club. Il ne constituait en aucun cas une demande de renoncement à la confidentialité des informations que vous nous avez confiées. Votre présence dans cet annuaire est entièrement facultative : aucune information de votre profil ne doit être rendue publique sans votre accord exprès. En l'absence d'un tel accord, votre profil ne sera pas affiché dans l'annuaire.")}
        ${p("Si vous ne souhaitez pas y figurer, votre décision sera naturellement respectée et n'aura aucune incidence sur votre qualité de mentor ni sur la considération que nous portons à votre engagement. Si vous avez déjà exprimé un refus, nous vous confirmons qu'il sera pris en compte et qu'aucune nouvelle sollicitation à ce sujet ne vous sera adressée.")}
        ${p("Nous tenons également à vous remercier sincèrement pour le rôle que vous avez accepté de jouer auprès des jeunes. En partageant votre expérience, vos conseils et une partie de votre temps, vous contribuez à leur permettre de mieux comprendre les parcours de formation et les réalités du monde professionnel. Votre engagement est précieux pour notre mission et nous en mesurons pleinement la valeur.")}
        ${p("Nous prenons vos remarques au sérieux et allons renforcer notre vigilance dans nos communications afin qu'elles soient toujours à la hauteur du respect dû à celles et ceux qui nous accordent leur confiance.")}
        ${p("Veuillez recevoir, Madame, Monsieur, l'expression de notre considération distinguée.")}
        <p style="color:#0f172a;font-size:0.95rem;line-height:1.6;margin:18px 0 0;"><strong>Cheikh Mohamdou Hady THIAM</strong><br>Président du club<br>Le Monde du Travail</p>`,
      footer: 'Le Monde du Travail · WOW — « Demain se prépare aujourd’hui »',
    });
    return this.sendMail({ to, subject: "Nos excuses au sujet de l'annuaire des mentors", html });
  }

  static async notifyMentorApplicationDecision({ to, fullName, accepted, response, hasAccount, setupUrl = null }) {
    const esc = (v) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const base = (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
    const html = this.opportunityMail({
      kicker: 'Mentorat',
      heading: accepted ? `Bienvenue parmi les mentors, ${esc(fullName)} ! 🌟` : `Merci pour votre candidature, ${esc(fullName)}`,
      body: accepted
        ? `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0 0 10px;">La Présidence du club a accepté votre candidature de mentor.${response ? ` ${esc(response)}` : ''}</p>
          <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0;">${setupUrl
            ? 'Nous avons créé votre compte avec <strong>cette adresse e-mail</strong> et ouvert votre Espace mentor. Il ne vous reste qu\'à choisir votre mot de passe (lien valable 7 jours), puis à ouvrir « Mon espace » › « Ouvrir mon espace mentor ».'
            : hasAccount
            ? 'Votre Espace mentor est déjà ouvert : connectez-vous et ouvrez « Mon espace », puis « Ouvrir mon espace mentor ».'
            : 'Créez votre compte sur le site avec <strong>cette adresse e-mail</strong> : votre Espace mentor s\'ouvrira automatiquement à votre première connexion.'}</p>`
        : `<p style="color:#475569;font-size:0.95rem;line-height:1.6;margin:0;">${esc(response || 'Nous ne pouvons pas donner suite pour le moment.')}</p>`,
      ctaLabel: accepted ? (setupUrl ? 'Choisir mon mot de passe' : hasAccount ? 'Me connecter' : 'Créer mon compte') : 'Découvrir le club',
      ctaUrl: accepted ? (setupUrl || `${base}/login${hasAccount ? '' : '#register'}`) : `${base}/about`,
      footer: 'Le Monde du Travail · WOW — « Demain se prépare aujourd’hui »',
    });
    return this.sendMail({ to, subject: accepted ? 'Votre candidature de mentor est acceptée' : 'Votre candidature de mentor', html });
  }
}

module.exports = EmailService;
