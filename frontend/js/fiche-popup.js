/**
 * Ressources et métiers : une fiche s'ouvre dans une fenêtre au-dessus de la liste (sans quitter la page).
 * La fiche est la page ressource.html ou job-detail.html affichée en mode « fenêtre » (?embed=1) : mêmes contenus.
 * Un clic avec Ctrl, Maj ou la molette garde le comportement habituel (nouvel onglet). Le bouton « Retour » ferme la fenêtre.
 */
(function () {
  'use strict';
  // Dans une fenêtre déjà ouverte (iframe) : pas de fenêtre dans la fenêtre, les liens gardent leur comportement
  if (window.top !== window.self) return;

  const LINK = /(^|\/)(ressource|job-detail)\.html\?(slug|id)=/;
  let overlay = null;
  let opener = null;
  let pushed = false;

  const embedUrl = (href) => `${href}${href.includes('?') ? '&' : '?'}embed=1`;

  function close(fromPopState) {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.documentElement.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (pushed && !fromPopState) { pushed = false; history.back(); } else pushed = false;
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    opener = null;
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab' || !overlay) return;
    const items = [...overlay.querySelectorAll('a[href], button')].filter((el) => !el.disabled);
    if (!items.length) return;
    const first = items[0]; const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function open(href, title) {
    close(true);
    overlay = document.createElement('div');
    overlay.className = 'rp-overlay';
    overlay.setAttribute('data-lenis-prevent', '');
    overlay.innerHTML = `<div class="rp-window" role="dialog" aria-modal="true" aria-label="${String(title || 'Fiche').replace(/"/g, '&quot;')}">
      <div class="rp-bar">
        <a class="rp-full" href="${href}">Ouvrir en pleine page ↗</a>
        <button type="button" class="rp-close" aria-label="Fermer la fiche">&times;</button>
      </div>
      <div class="rp-loading" aria-hidden="true">Chargement de la fiche…</div>
      <iframe class="rp-frame" title="Fiche" src="${embedUrl(href)}"></iframe>
    </div>`;
    document.body.appendChild(overlay);
    document.documentElement.style.overflow = 'hidden';
    const frame = overlay.querySelector('iframe');
    frame.addEventListener('load', () => { overlay?.querySelector('.rp-loading')?.remove(); try { frame.contentDocument.title && frame.setAttribute('title', frame.contentDocument.title); } catch (_) { /* même origine : sans conséquence si refusé */ } });
    overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('.rp-close')) close(); });
    document.addEventListener('keydown', onKey);
    history.pushState({ rpFiche: true }, '');
    pushed = true;
    overlay.querySelector('.rp-close').focus();
  }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.closest('.rp-overlay')) return;
    const href = a.getAttribute('href') || '';
    if (!LINK.test(href)) return;
    e.preventDefault();
    opener = a;
    open(href, a.textContent.trim().slice(0, 120));
  });

  window.addEventListener('popstate', () => { if (overlay) close(true); });

  // Pour les pages qui ouvrent une fiche par script (ex. cartes de métiers) : retourne false si la fenêtre n'a pas pu s'ouvrir
  window.FichePopup = { open: (href, title) => { if (!LINK.test(href)) return false; opener = document.activeElement; open(href, title || 'Fiche'); return true; } };
})();
