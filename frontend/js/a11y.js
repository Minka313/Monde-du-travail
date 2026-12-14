/**
 * Accessibilité commune à toutes les pages : fenêtres modales (role="dialog" / aria-modal).
 * - Échap ferme la fenêtre du dessus ;
 * - Tab reste dans la fenêtre ;
 * - à la fermeture, le focus revient là où il était avant l'ouverture.
 * Ne change rien aux pages sans fenêtre modale.
 */
(function () {
  'use strict';
  const DIALOG = '[role="dialog"], [aria-modal="true"]';
  const CLOSERS = '[data-close], .fd-modal-close, .dossier-close-btn, .avatar-modal-close, .modal-close, .mobile-nav-close, button[aria-label^="Fermer"], button[aria-label^="Close"], button[title="Fermer"]';
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const openers = new WeakMap();
  // Dernier élément activé hors d'une fenêtre : c'est lui qui retrouvera le focus à la fermeture
  let lastOutside = null;
  const noteOutside = (el) => { if (el && el !== document.body && el.nodeType === 1 && !el.closest(DIALOG)) lastOutside = el; };
  document.addEventListener('focusin', (e) => noteOutside(e.target), true);
  document.addEventListener('pointerdown', (e) => noteOutside(e.target.closest && e.target.closest('a, button, [role="button"], input, select, [tabindex]')), true);

  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const openDialogs = () => Array.from(document.querySelectorAll(DIALOG)).filter((d) => visible(d) && !d.closest('[hidden]'));
  const focusables = (root) => Array.from(root.querySelectorAll(FOCUSABLE)).filter(visible);

  // Mémorise l'élément qui avait le focus quand une fenêtre apparaît, et le lui rend à sa disparition
  const seen = new Set();
  function watch() {
    openDialogs().forEach((d) => {
      if (seen.has(d)) return;
      seen.add(d);
      openers.set(d, lastOutside);
      if (!d.contains(document.activeElement)) {
        const first = focusables(d)[0];
        if (first) { try { first.focus({ preventScroll: true }); } catch (_) { /* focus impossible */ } }
      }
    });
  }
  function restore() {
    // Une fenêtre fermée ou retirée du DOM rend le focus à son déclencheur
    Array.from(seen).forEach((d) => {
      if (d.isConnected && visible(d)) return;
      seen.delete(d);
      const back = openers.get(d);
      if (back && back.isConnected && visible(back) && !openDialogs().length) { try { back.focus({ preventScroll: true }); } catch (_) { /* focus impossible */ } }
    });
  }
  // Déclenché seulement quand le DOM change (ajout/retrait de nœuds) ou après un clic : jamais à chaque défilement
  let timer = null;
  const schedule = (delay) => { clearTimeout(timer); timer = setTimeout(() => { watch(); restore(); }, delay); };
  new MutationObserver(() => schedule(80)).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('click', () => { schedule(120); setTimeout(() => { watch(); restore(); }, 500); }, true);

  document.addEventListener('keydown', (e) => {
    const dialogs = openDialogs();
    if (!dialogs.length) return;
    const top = dialogs[dialogs.length - 1];
    if (e.key === 'Escape') {
      const closer = top.querySelector(CLOSERS);
      if (closer && visible(closer)) { e.preventDefault(); closer.click(); }
      return;
    }
    if (e.key === 'Tab') {
      const items = focusables(top);
      if (!items.length) return;
      const first = items[0]; const last = items[items.length - 1];
      if (!top.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
})();
