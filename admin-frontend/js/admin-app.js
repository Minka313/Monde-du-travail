(function() {
  'use strict';

  // Chaque onglet de l'admin est strictement soumis à une permission RBAC.
  // La source de vérité est le backend : les permissions et rôles viennent de /auth/me.
  const MODULE_PERMISSIONS = {
    dashboard: 'dashboard.read',
    analytics: 'analytics.read',
    visiteurs: 'analytics.read',
    organization: 'organization.read',
    // Examen des rapports : Présidence (Ultra Admin) uniquement
    rapports: 'reports.review',
    // Mentorat : Présidence (Ultra Admin) uniquement ; les mentors utilisent leur Espace Mentor
    mentorat: 'mentoring.manage',
    // Propositions des mentors sur les fiches : Présidence, admins Formations ou Métiers
    suggestions: 'formation.update',
    // Écoute : messages des jeunes à la Présidence (Ultra Admin uniquement)
    ecoute: 'ecoute.manage',
    formations: 'formation.read',
    metiers: 'metier.read',
    opportunites: 'opportunite.read',
    blog: 'blog.read',
    forum: 'forum.read',
    users: 'users.read',
    admins: 'admins.read',
    approvals: 'approvals.read',
    logs: 'logs.read',
    notifications: 'notifications.send',
    vitrine: 'vitrine.manage',
    settings: 'settings.manage',
  };

  window.AdminApp = {
    currentUser: null,
    authorizedModules: [],

    hasPermission: function(user, permission) {
      if (!permission) return true;
      // Seul l'ULTRA_ADMIN possède un passe-droit total
      if (user?.role === 'ULTRA_ADMIN') return true;
      const permissions = user?.permissions || [];
      return permissions.includes('*') || permissions.includes(permission);
    },

    /**
     * Tant que la double authentification n'est pas activée, l'administration reste
     * fermée derrière une fenêtre d'activation (application d'authentification + code).
     */
    ensureTwoFactor: async function() {
      let enabled;
      try {
        const res = await window.AdminApi.twoFactor.getStatus();
        enabled = Boolean(res?.data?.enabled);
      } catch (_) {
        return; // service indisponible : on ne bloque pas l'accès
      }
      if (enabled) return;

      await new Promise((resolve) => {
        const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
        const overlay = document.createElement('div');
        overlay.id = 'force-2fa-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:20000;background:rgba(9,27,46,0.92);display:flex;align-items:center;justify-content:center;padding:1rem;overflow-y:auto;';
        overlay.innerHTML = `
          <div role="dialog" aria-modal="true" aria-labelledby="f2fa-title" style="background:#fff;color:#0f172a;max-width:520px;width:100%;border-radius:16px;padding:1.75rem;box-shadow:0 25px 60px rgba(0,0,0,0.4);">
            <h2 id="f2fa-title" style="margin:0 0 0.5rem;font-size:1.3rem;">🔐 Sécurisez votre accès à l'administration</h2>
            <p style="margin:0 0 1rem;color:#475569;line-height:1.55;font-size:0.95rem;">Pour protéger les données des membres, la <strong>double authentification</strong> est obligatoire pour toute l'équipe. À chaque connexion, un code à 6 chiffres vous sera demandé en plus du mot de passe.</p>
            <p style="margin:0 0 0.75rem;font-weight:700;font-size:0.95rem;">Choisissez comment recevoir votre code :</p>
            <div id="f2fa-step" style="display:grid;gap:0.6rem;">
              <button type="button" class="btn btn-secondary" id="f2fa-start" style="justify-content:flex-start;text-align:left;padding:0.85rem 1rem;line-height:1.4;"><span>📱 <strong>Application sur mon téléphone</strong><br><small style="font-weight:400;">Google Authenticator ou Microsoft Authenticator, fonctionne même sans connexion</small></span></button>
              <button type="button" class="btn btn-secondary" id="f2fa-email" style="justify-content:flex-start;text-align:left;padding:0.85rem 1rem;line-height:1.4;"><span>✉️ <strong>Code par e-mail</strong> (sans téléphone)<br><small style="font-weight:400;">Un code arrive dans votre boîte e-mail à chaque connexion</small></span></button>
            </div>
            <p id="f2fa-error" role="alert" style="color:#b91c1c;font-size:0.88rem;min-height:1.2em;margin:0.75rem 0 0;"></p>
            <p style="margin:0.75rem 0 0;font-size:0.8rem;color:#64748b;text-align:center;">Pas maintenant ? <button type="button" id="f2fa-logout" style="border:0;background:none;color:#0369a1;text-decoration:underline;cursor:pointer;font:inherit;">Se déconnecter</button></p>
          </div>`;
        document.body.appendChild(overlay);
        const step = overlay.querySelector('#f2fa-step');
        const error = overlay.querySelector('#f2fa-error');
        overlay.querySelector('#f2fa-logout').addEventListener('click', () => this.logout());

        // Saisie d'un code, commune aux deux méthodes
        const codeForm = () => `
            <div style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap;">
              <input type="text" id="f2fa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" aria-label="Code à 6 chiffres" style="width:150px;text-align:center;font-size:1.25rem;font-weight:700;letter-spacing:0.2em;padding:0.5rem;border:1.5px solid #cbd5e1;border-radius:8px;">
              <button type="button" class="btn btn-primary" id="f2fa-verify">Activer</button>
            </div>`;
        const bindCode = (verifyFn) => {
          const input = step.querySelector('#f2fa-code');
          const verify = step.querySelector('#f2fa-verify');
          input.focus();
          const submit = async () => {
            const code = input.value.replace(/\s/g, '');
            if (!/^\d{6}$/.test(code)) { error.textContent = 'Saisissez le code à 6 chiffres.'; return; }
            verify.disabled = true;
            error.textContent = '';
            try {
              await verifyFn(code);
              overlay.remove();
              resolve();
            } catch (e) {
              error.textContent = e.message || 'Code incorrect.';
              verify.disabled = false;
              input.select();
            }
          };
          verify.addEventListener('click', submit);
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        };

        const showEmailStep = (data) => {
          step.style.display = 'block';
          step.style.textAlign = 'center';
          step.innerHTML = `
            <p style="margin:0 0 0.75rem;font-size:0.92rem;color:#334155;">✉️ Un code à 6 chiffres vient d'être envoyé à <strong>${esc(data.sentTo || 'votre adresse e-mail')}</strong>. Il est valable ${esc(data.expiresInMinutes || 10)} minutes (pensez à regarder dans les courriers indésirables).</p>
            ${codeForm()}
            <p style="margin:0.75rem 0 0;font-size:0.82rem;"><button type="button" id="f2fa-resend" style="border:0;background:none;color:#0369a1;text-decoration:underline;cursor:pointer;font:inherit;">Renvoyer un code</button></p>`;
          bindCode((code) => window.AdminApi.twoFactor.verifyEmail(code));
          step.querySelector('#f2fa-resend').addEventListener('click', async (e) => {
            e.target.disabled = true;
            try {
              const res = await window.AdminApi.twoFactor.setupEmail();
              error.style.color = '#047857';
              error.textContent = res.message || 'Nouveau code envoyé';
            } catch (err) {
              error.style.color = '#b91c1c';
              error.textContent = err.message;
            } finally {
              setTimeout(() => { e.target.disabled = false; error.style.color = '#b91c1c'; }, 30000);
            }
          });
        };

        const showCodeStep = (data) => {
          step.style.display = 'block';
          step.style.textAlign = 'center';
          const secret = String(data.secret || '').match(/.{1,4}/g)?.join(' ') || '';
          step.innerHTML = `
            <img src="${esc(data.qrCodeUrl)}" alt="QR code de configuration" width="200" height="200" style="display:block;margin:0 auto 0.75rem;border:1px solid #e2e8f0;border-radius:8px;">
            <p style="margin:0 0 0.75rem;font-size:0.82rem;color:#64748b;">Pas de lecteur de QR code ? Saisissez cette clé dans l'application :<br><code style="font-size:0.95rem;font-weight:700;letter-spacing:0.08em;user-select:all;">${esc(secret)}</code></p>
            ${codeForm()}`;
          bindCode((code) => window.AdminApi.twoFactor.verify(code));
        };

        overlay.querySelector('#f2fa-email').addEventListener('click', async (e) => {
          e.target.closest('button').disabled = true;
          error.textContent = '';
          try {
            const res = await window.AdminApi.twoFactor.setupEmail();
            showEmailStep(res.data || {});
          } catch (err) {
            error.textContent = err.message || 'Envoi du code impossible. Réessaie.';
            e.target.closest('button').disabled = false;
          }
        });

        overlay.querySelector('#f2fa-start').addEventListener('click', async (e) => {
          e.target.closest('button').disabled = true;
          error.textContent = '';
          try {
            const res = await window.AdminApi.twoFactor.setup();
            showCodeStep(res.data || {});
          } catch (err) {
            error.textContent = err.message || 'Impossible de préparer la double authentification. Réessaie.';
            e.target.closest('button').disabled = false;
          }
        });
      });
    },

    // Un compte est admin s'il a le rôle de base ADMIN/ULTRA_ADMIN
    // ou au moins un rôle admin effectif (renvoyé par le backend).
    isAdminUser: function(user) {
      return ['ADMIN', 'ULTRA_ADMIN'].includes(user?.role)
        || (user?.adminRoles || []).length > 0;
    },

    // Modules accessibles à tout compte de l'équipe, en plus de ceux que ses permissions ouvrent :
    // « accueil » (Mon espace) pour tous, « espace_mentor » pour les mentors (la Présidence passe par « Mentorat »).
    getAuthorizedModules: function(user) {
      if (!user) return [];
      const modules = this.getPermittedModules(user);
      const isMentor = (user.adminRoles || []).includes('MENTOR_EXPERT');
      if (isMentor && !modules.includes('mentorat')) modules.push('espace_mentor');
      modules.push('accueil');
      return modules;
    },

    // Page d'arrivée : le tableau de bord pour qui y a droit, sinon l'accueil personnalisé
    getDefaultModule: function(authorized = this.authorizedModules || []) {
      return authorized.includes('dashboard') ? 'dashboard' : (authorized.includes('accueil') ? 'accueil' : authorized[0] || null);
    },

    getPermittedModules: function(user) {
      if (!user) return [];
      // Seul l'ULTRA_ADMIN (ou porteur de la permission globale *) a accès à tous les modules
      if (user?.role === 'ULTRA_ADMIN' || (user?.permissions || []).includes('*')) {
        return Object.keys(MODULE_PERMISSIONS);
      }

      return Object.keys(MODULE_PERMISSIONS).filter(module => {
        if (module === 'dashboard') {
          return this.hasPermission(user, 'dashboard.read');
        }
        if (module === 'approvals') {
          return this.hasPermission(user, 'approvals.read')
            || this.hasPermission(user, 'membership.read')
            || this.hasPermission(user, 'membership.approve');
        }
        if (module === 'vitrine') {
          return this.hasPermission(user, 'vitrine.manage')
            || this.hasPermission(user, 'media.manage')
            || this.hasPermission(user, 'settings.manage');
        }
        if (module === 'notifications') {
          return this.hasPermission(user, 'notifications.send')
            || this.hasPermission(user, 'settings.manage');
        }
        if (module === 'analytics') {
          return this.hasPermission(user, 'analytics.read');
        }
        if (module === 'suggestions') {
          return this.hasPermission(user, 'formation.update') || this.hasPermission(user, 'metier.update');
        }
        const requiredPerm = MODULE_PERMISSIONS[module];
        return requiredPerm ? this.hasPermission(user, requiredPerm) : false;
      });
    },

    login: async function(email, password) {
      const response = await window.AdminApi.auth.login(email, password);
      window.AdminApi.setToken(response.data.accessToken);
      if (response.data.refreshToken && window.AdminApi.setRefreshToken) {
        window.AdminApi.setRefreshToken(response.data.refreshToken);
      }
      return response.data;
    },

    logout: async function() {
      try {
        await window.AdminApi.auth.logout();
      } catch (e) {
        // ignore
      }
      window.AdminApi.removeTokens();
      const loginUrl = (window.location.protocol === 'file:' || window.location.pathname.includes('/admin-frontend/')) ? 'login.html' : '/admin-frontend/login.html';
      window.location.href = loginUrl;
    },

    guard: async function() {
      const loading = document.getElementById('admin-loading');
      const root = document.getElementById('admin-root');
      const denied = document.getElementById('admin-denied');
      const loginUrl = (window.location.protocol === 'file:' || window.location.pathname.includes('/admin-frontend/')) ? 'login.html' : '/admin-frontend/login.html';

      if (loading) loading.classList.remove('hidden');
      if (root) root.classList.add('hidden');
      if (denied) denied.classList.add('hidden');

      if (!window.AdminApi || !window.AdminApi.isLoggedIn()) {
        if (loading) loading.classList.add('hidden');
        window.location.href = loginUrl;
        return false;
      }

      try {
        const response = await window.AdminApi.auth.me();
        const user = response.data;

        if (!user) {
          window.AdminApi.removeToken();
          if (loading) loading.classList.add('hidden');
          window.location.href = loginUrl;
          return false;
        }

        if (!this.isAdminUser(user)) {
          window.AdminApi.removeTokens();
          if (loading) loading.classList.add('hidden');
          if (denied) denied.classList.remove('hidden');
          return false;
        }

        this.currentUser = user;
        this.authorizedModules = this.getAuthorizedModules(user);

        // Double authentification obligatoire pour toute l'équipe d'administration
        if (loading) loading.classList.add('hidden');
        await this.ensureTwoFactor();

        if (loading) loading.classList.add('hidden');
        if (root) root.classList.remove('hidden');

        const userName = document.getElementById('admin-user-name');
        if (userName) {
          const roleLabel = window.AdminPages?.formatUserRole ? window.AdminPages.formatUserRole(user) : (user.role === 'ULTRA_ADMIN' ? '👑 Ultra Admin' : user.role);
          userName.textContent = `${user.firstName} ${user.lastName} • ${roleLabel}`;
        }

        const logoutBtn = document.getElementById('admin-logout-btn');
        if (logoutBtn && !logoutBtn.dataset.bound) {
          logoutBtn.dataset.bound = 'true';
          logoutBtn.addEventListener('click', () => this.logout());
        }

        return true;
      } catch (error) {
        window.AdminApi.removeToken();
        if (loading) loading.classList.add('hidden');
        window.location.href = loginUrl;
        return false;
      }
    },
  };
})();
