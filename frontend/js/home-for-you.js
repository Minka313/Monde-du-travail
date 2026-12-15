/**
 * Accueil personnalisé : section « Pour vous » (index.html).
 * Le visiteur choisit sa situation ; les pistes proposées s'adaptent. Le choix est gardé sur l'appareil
 * (localStorage) et, si le visiteur est connecté, enregistré sur son compte (GET/PUT /api/me/profile).
 * Les liens ne mènent qu'à des pages existantes du site.
 */
(function () {
  'use strict';
  const STORE = 'mdt_profile_type';

  const TYPES = [
    { value: 'LYCEEN', label: 'Lycéen·ne ou élève', icon: '🎒' },
    { value: 'ETUDIANT', label: 'Étudiant·e', icon: '🎓' },
    { value: 'DIPLOME', label: 'Jeune diplômé·e', icon: '📜' },
    { value: 'EMPLOI', label: 'En recherche d\'emploi', icon: '🔎' },
    { value: 'ENTREPRENEUR', label: 'Entrepreneur·e', icon: '🚀' },
    { value: 'AUTRE', label: 'Autre', icon: '✨' },
  ];

  const C = {
    riasec: { icon: '🧭', title: 'Découvrez votre profil', text: 'Le test RIASEC vous aide à repérer les métiers qui vous correspondent : une aide à la réflexion, pas un verdict.', href: 'test-riasec.html', cta: 'Passer le test' },
    metiers: { icon: '💼', title: 'Explorez les métiers', text: 'Des fiches détaillées : études, compétences et débouchés.', href: 'job.html', cta: 'Voir les métiers' },
    concours: { icon: '🎯', title: 'Concours et bourses', text: 'Les concours et bourses à préparer, avec leur date limite et le lien officiel.', href: 'ressources.html', cta: 'Voir les ressources' },
    programmes: { icon: '🌍', title: 'Bourses et programmes', text: 'Bourses d\'études et programmes ouverts aux étudiants, avec les conditions et les dates.', href: 'ressources.html', cta: 'Voir les ressources' },
    appels: { icon: '📣', title: 'Concours et appels à candidatures', text: 'Les concours et appels ouverts, avec les conditions et le lien officiel pour candidater.', href: 'ressources.html', cta: 'Voir les ressources' },
    projets: { icon: '💡', title: 'Appels et programmes pour projets', text: 'Les appels à candidatures et programmes à surveiller pour faire avancer votre projet.', href: 'ressources.html', cta: 'Voir les ressources' },
    formations: { icon: '📚', title: 'Développez vos compétences', text: 'Les formations et ateliers du club, à votre rythme.', href: 'formations.html', cta: 'Voir les formations' },
    mentors: { icon: '🤝', title: 'Parlez à un mentor', text: 'Des professionnels et étudiants avancés qui acceptent d\'accompagner des jeunes.', href: 'mentors.html', cta: 'Découvrir les mentors' },
    forum: { icon: '💬', title: 'Échangez avec la communauté', text: 'Posez vos questions et partagez votre expérience sur le forum.', href: 'forum.html', cta: 'Aller au forum' },
  };

  const PATHS = {
    LYCEEN: ['riasec', 'metiers', 'concours', 'mentors'],
    ETUDIANT: ['programmes', 'formations', 'mentors', 'forum'],
    DIPLOME: ['appels', 'formations', 'mentors', 'metiers'],
    EMPLOI: ['appels', 'formations', 'mentors', 'forum'],
    ENTREPRENEUR: ['formations', 'mentors', 'forum', 'projets'],
    AUTRE: ['riasec', 'metiers', 'concours', 'mentors'],
    DEFAULT: ['riasec', 'metiers', 'concours', 'mentors'],
  };

  const isKnown = (v) => TYPES.some((t) => t.value === v);
  const readLocal = () => { try { const v = localStorage.getItem(STORE); return isKnown(v) ? v : null; } catch (_) { return null; } };
  const writeLocal = (v) => { try { v ? localStorage.setItem(STORE, v) : localStorage.removeItem(STORE); } catch (_) { /* stockage indisponible */ } };
  const loggedIn = () => Boolean(window.Api?.isLoggedIn?.());

  function init() {
    const chips = document.getElementById('fyChips');
    const grid = document.getElementById('fyGrid');
    const intro = document.getElementById('fyIntro');
    if (!chips || !grid) return;

    let current = readLocal();

    function render() {
      chips.querySelectorAll('button[data-type]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.type === current)));
      const label = TYPES.find((t) => t.value === current)?.label;
      intro.textContent = label
        ? `Voici des pistes pour vous (${label.toLowerCase()}). Vous pouvez changer à tout moment.`
        : 'Choisissez votre situation pour voir des pistes adaptées, ou commencez par ces pistes.';
      const keys = PATHS[current] || PATHS.DEFAULT;
      grid.innerHTML = keys.map((k) => {
        const c = C[k];
        return `<a class="fy-card" href="${c.href}"><span class="fy-icon" aria-hidden="true">${c.icon}</span><strong>${c.title}</strong><span class="fy-text">${c.text}</span><span class="fy-cta">${c.cta} →</span></a>`;
      }).join('');
    }

    chips.innerHTML = TYPES.map((t) => `<button type="button" class="fy-chip" data-type="${t.value}" aria-pressed="false">${t.icon} ${t.label}</button>`).join('');
    chips.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-type]');
      if (!b) return;
      current = current === b.dataset.type ? null : b.dataset.type; // un second clic retire le choix
      writeLocal(current);
      render();
      try { window.AnalyticsTracker?.track?.('home_profile_select', 'home', current || 'none', {}); } catch (_) { /* suivi facultatif */ }
      if (loggedIn()) {
        try { await window.Api.request('/me/profile', { method: 'PUT', body: JSON.stringify({ profileType: current }) }); } catch (_) { /* le choix reste gardé sur l'appareil */ }
      }
    });

    render();

    // Connecté : la situation du compte prime sur celle de l'appareil
    if (loggedIn()) {
      window.Api.request('/me/profile').then((res) => {
        const remote = res?.data?.profileType || null;
        if (remote && isKnown(remote) && remote !== current) { current = remote; writeLocal(remote); render(); }
        else if (!remote && current) { window.Api.request('/me/profile', { method: 'PUT', body: JSON.stringify({ profileType: current }) }).catch(() => {}); }
      }).catch(() => { /* la section reste utilisable avec le choix local */ });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
