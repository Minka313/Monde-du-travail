/**
 * Page Communauté : l'accueil de la communauté (questions, actualités, rencontres, groupes, annonces).
 * Données : GET /api/community/feed (public ; plus riche pour un adhérent connecté).
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICONS = { meeting: '🎥', group: '👥', question: '💬', unanswered: '🆘', blog: '📰', announcement: '📣' };
  const TAGS = { meeting: 'Rencontre', group: 'Groupe', question: 'Question', unanswered: 'À aider', blog: 'Actualité', announcement: 'Annonce' };
  const FILTERS = [['all', 'Tout'], ['question', 'Questions'], ['unanswered', 'Sans réponse'], ['blog', 'Actualités'], ['announcement', 'Annonces']];
  let data = null; let filter = 'all';

  const ago = (d) => {
    const mins = Math.max(1, Math.round((Date.now() - new Date(d)) / 60000));
    if (mins < 60) return `il y a ${mins} min`;
    if (mins < 1440) return `il y a ${Math.round(mins / 60)} h`;
    const days = Math.round(mins / 1440);
    return days < 30 ? `il y a ${days} jour${days > 1 ? 's' : ''}` : new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  };
  const when = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + ' à ' + new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  function item(i) {
    const live = i.live ? ' is-live' : (i.type === 'unanswered' ? ' is-help' : '');
    const date = i.type === 'meeting' ? (i.live ? '' : when(i.at)) : (i.at ? ago(i.at) : '');
    return `<li><a class="cf-item${live}" href="${esc(i.url)}"><span class="cf-ico" aria-hidden="true">${ICONS[i.type] || '•'}</span><span class="cf-body"><strong>${esc(i.title)}</strong><small>${[i.category, i.excerpt, date].filter(Boolean).map(esc).join(' · ')}</small>${i.live ? '<span class="cf-tag live">En direct</span>' : `<span class="cf-tag${i.type === 'unanswered' ? ' help' : ''}">${TAGS[i.type] || ''}</span>`}</span></a></li>`;
  }

  function renderUpcoming() {
    const box = $('cfUpcoming');
    if (data.audience !== 'member') {
      box.innerHTML = `<div class="cf-lock">🔒 Les <strong>rencontres en visio</strong> sont réservées aux adhérents du club. Les groupes, les annonces et le forum restent accessibles depuis le <a href="salon.html">Salon</a>.<br>${data.audience === 'public' ? '<a class="btn btn-primary btn-sm" href="login.html">Me connecter ou créer un compte</a>' : '<a class="btn btn-primary btn-sm" href="profile.html#accueil">Demander mon adhésion</a>'}</div>`;
      return;
    }
    box.innerHTML = data.upcoming.length
      ? `<ul class="cf-list">${data.upcoming.map(item).join('')}</ul>`
      : '<div class="cf-empty">Aucune rencontre ni groupe ouvert pour le moment. Les prochaines dates apparaîtront ici dès qu\'elles seront planifiées.</div>';
  }

  function renderRecent() {
    $('cfFilters').innerHTML = FILTERS.map(([key, label]) => `<button type="button" class="cf-chip" data-f="${key}" aria-pressed="${key === filter}">${label}</button>`).join('');
    const list = data.recent.filter((i) => filter === 'all' || i.type === filter || (filter === 'question' && i.type === 'unanswered'));
    $('cfRecent').innerHTML = list.length
      ? `<ul class="cf-list">${list.map(item).join('')}</ul>`
      : `<div class="cf-empty">${filter === 'all' || filter === 'question' || filter === 'unanswered' ? 'Rien ici pour le moment. <a href="forum-create.html">Posez la première question</a> : la communauté vous répond, et votre question aidera aussi ceux qui se la posent.' : 'Rien dans cette catégorie pour le moment.'}</div>`;
    $('cfFilters').querySelectorAll('.cf-chip').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; renderRecent(); }));
    const s = data.stats || {};
    $('cfStats').textContent = s.topics ? `${s.topics} question${s.topics > 1 ? 's' : ''} au forum${s.unanswered ? ` · ${s.unanswered} sans réponse` : ''}` : '';
    const help = $('cfHelpCount');
    if (help) help.textContent = s.unanswered ? `${s.unanswered} question${s.unanswered > 1 ? 's' : ''} attend${s.unanswered > 1 ? 'ent' : ''} une réponse` : 'Aidez une personne qui se pose une question';
  }

  async function init() {
    if (!$('cfRecent')) return;
    try {
      const res = await window.Api.request('/community/feed');
      data = res.data;
    } catch (_) {
      $('cfUpcoming').innerHTML = '<div class="cf-empty">L'accueil de la communauté est momentanément indisponible. Réessayez dans un instant.</div>';
      $('cfRecent').innerHTML = '<div class="cf-empty">Vous pouvez en attendant consulter le <a href="forum.html">forum</a> ou les <a href="blog.html">actualités</a>.</div>';
      return;
    }
    renderUpcoming(); renderRecent();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
