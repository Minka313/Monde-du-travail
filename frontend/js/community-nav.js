/**
 * Menu commun de la Communauté : sur toutes les pages communautaires, on se sent dans le même lieu.
 * Fil · Questions · Groupes · Rencontres · Salon · Actualités · Écrire au club.
 * Les pages réservées aux adhérents portent un cadenas pour les autres : elles expliquent comment rejoindre.
 */
(function () {
  'use strict';
  const PAGE = (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
  const ACTIVE = {
    communaute: 'fil', forum: 'questions', 'forum-topic': 'questions', 'forum-create': 'questions',
    groupes: 'groupes', reunions: 'rencontres', salon: 'salon', blog: 'actus', 'blog-post': 'actus',
  }[PAGE];
  if (!ACTIVE) return;

  function isAdherent() {
    try {
      const user = JSON.parse(localStorage.getItem('currentUser') || 'null');
      return Boolean(user) && user.role !== 'VISITOR';
    } catch (_) { return false; }
  }

  function build() {
    const member = isAdherent();
    const items = [
      ['fil', '🏠', 'Fil', 'communaute.html', false],
      ['questions', '💬', 'Questions', 'forum.html', false],
      ['groupes', '👥', 'Groupes', 'groupes.html', true],
      ['rencontres', '🎥', 'Rencontres', 'reunions.html', true],
      ['salon', '🗨️', 'Salon', 'salon.html', true],
      ['actus', '📰', 'Actualités', 'blog.html', false],
    ];
    const nav = document.createElement('nav');
    nav.className = 'cn-bar';
    nav.setAttribute('aria-label', 'Communauté');
    nav.innerHTML = `<div class="cn-inner"><span class="cn-label">Communauté</span>${items.map(([key, icon, label, href, locked]) => `<a class="cn-link" href="${href}"${key === ACTIVE ? ' aria-current="page"' : ''}${locked && !member ? ' title="Réservé aux adhérents du club"' : ''}><span aria-hidden="true">${icon}</span>${label}${locked && !member ? '<span class="cn-lock" aria-hidden="true">🔒</span><span class="sr-only"> (réservé aux adhérents)</span>' : ''}</a>`).join('')}<a class="cn-link cn-write" href="profile.html#ecoute">✍️ Écrire au club</a></div>`;
    const main = document.querySelector('main');
    if (main) main.insertBefore(nav, main.firstChild);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
