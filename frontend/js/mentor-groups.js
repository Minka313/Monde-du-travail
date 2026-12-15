/**
 * Groupes de mentorat (groupes.html) : parcourir, demander à rejoindre, suivre ses séances ;
 * pour les mentors et la Présidence : créer un groupe, décider des demandes, planifier des séances en visio.
 * Les droits sont vérifiés par l'API (/api/mentor-groups) : cette page ne fait qu'afficher ce qui est permis.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar' });
  const api = (path, options) => window.Api.request(`/mentor-groups${path}`, options);
  const send = (method, body) => ({ method, body: JSON.stringify(body || {}) });

  const STATUS_LABEL = { OPEN: 'Ouvert', CLOSED: 'Fermé aux demandes', ARCHIVED: 'Archivé' };
  const MY_LABEL = { ACTIVE: ['Vous êtes membre', 'is-ok'], PENDING: ['Demandez en attente', 'is-wait'], REFUSED: ['Demande non retenue', 'is-off'], LEFT: ['Vous avez quitté ce groupe', 'is-off'] };
  const state = { data: null, mentors: [] };

  function flash(text, kind) {
    const el = $('gpStatus');
    el.textContent = text || '';
    el.className = `gp-status${kind ? ` is-${kind}` : ''}`;
  }

  async function run(action, okText) {
    flash('Un instant…');
    try {
      await action();
      flash(okText || '', okText ? 'ok' : '');
      await load();
    } catch (error) {
      flash(error.message || 'Action impossible pour le moment.', 'error');
    }
  }

  function memberList(g) {
    const rows = (g.members || []).filter((m) => ['PENDING', 'ACTIVE'].includes(m.status));
    if (!rows.length) return '<p class="gp-meta">Aucun membre ni demande pour le moment.</p>';
    return `<ul class="gp-list">${rows.map((m) => `
      <li><span><strong>${esc(m.fullName)}</strong> <span class="gp-tag ${m.status === 'ACTIVE' ? 'is-ok' : 'is-wait'}">${m.status === 'ACTIVE' ? 'Membre' : 'En attente'}</span>${m.message ? `<br><span class="gp-meta">« ${esc(m.message)} »</span>` : ''}</span>
        <span class="gp-actions">${m.status === 'PENDING'
    ? `<button type="button" class="btn btn-primary btn-sm" data-act="decide" data-id="${esc(g.id)}" data-member="${esc(m.id)}" data-decision="ACCEPTED">Accepter</button><button type="button" class="btn btn-outline btn-sm" data-act="decide" data-id="${esc(g.id)}" data-member="${esc(m.id)}" data-decision="REFUSED">Refuser</button>`
    : `<button type="button" class="btn btn-outline btn-sm" data-act="decide" data-id="${esc(g.id)}" data-member="${esc(m.id)}" data-decision="REMOVED" data-confirm="Retirer ${esc(m.fullName)} du groupe ?">Retirer</button>`}</span></li>`).join('')}</ul>`;
  }

  function sessionList(g) {
    const rows = (g.sessions || []).filter((s) => !s.cancelled && new Date(s.startsAt) > new Date(Date.now() - 3600000));
    if (!rows.length) return '<p class="gp-meta">Aucune séance planifiée pour le moment.</p>';
    return `<ul class="gp-list">${rows.map((s) => `<li><span><strong>${esc(s.topic || 'Séance')}</strong><br><span class="gp-meta">${esc(when(s.startsAt))} · ${esc(s.durationMinutes)} min</span></span><a class="btn btn-primary btn-sm" href="${esc(s.visioUrl)}">Rejoindre la visio</a></li>`).join('')}</ul>`;
  }

  function manager(g) {
    const toLocal = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
    return `
      <details><summary>Membres et demandes${g.pendingCount ? ` (${g.pendingCount} en attente)` : ''}</summary>${memberList(g)}</details>
      ${g.status === 'ARCHIVED' ? '' : `<details><summary>Planifier une séance en visio</summary>
        <form class="gp-form" data-form="session" data-id="${esc(g.id)}">
          <div class="gp-row">
            <label>Date et heure (Dakar)<input type="datetime-local" name="startsAt" required value="${toLocal}"></label>
            <label>Durée (minutes)<input type="number" name="durationMinutes" min="15" max="480" value="60"></label>
          </div>
          <label>Sujet<input name="topic" maxlength="120" placeholder="Ex. : méthode pour les maths du concours"></label>
          <button type="submit" class="btn btn-primary btn-sm">Planifier et inviter les membres</button>
        </form></details>`}
      <details><summary>Réglages du groupe</summary>
        <form class="gp-form" data-form="settings" data-id="${esc(g.id)}">
          <label>Places<input type="number" name="capacity" min="2" max="50" value="${esc(g.capacity)}"></label>
          <button type="submit" class="btn btn-outline btn-sm">Enregistrer</button>
        </form>
        <div class="gp-actions" style="margin-top:0.6rem;">
          ${g.status === 'OPEN' ? `<button type="button" class="btn btn-outline btn-sm" data-act="status" data-id="${esc(g.id)}" data-status="CLOSED">Fermer aux demandes</button>` : ''}
          ${g.status === 'CLOSED' ? `<button type="button" class="btn btn-outline btn-sm" data-act="status" data-id="${esc(g.id)}" data-status="OPEN">Rouvrir aux demandes</button>` : ''}
          ${g.status !== 'ARCHIVED' ? `<button type="button" class="btn btn-outline btn-sm" data-act="status" data-id="${esc(g.id)}" data-status="ARCHIVED" data-confirm="Archiver ce groupe ? Il ne sera plus visible des membres.">Archiver</button>` : `<button type="button" class="btn btn-outline btn-sm" data-act="status" data-id="${esc(g.id)}" data-status="CLOSED">Désarchiver</button>`}
        </div>
      </details>`;
  }

  function card(g) {
    const my = g.myStatus ? MY_LABEL[g.myStatus] : null;
    let action = '';
    if (!g.canManage) {
      if (g.myStatus === 'ACTIVE') action = '<button type="button" class="btn btn-outline btn-sm" data-act="leave" data-id="' + esc(g.id) + '" data-confirm="Quitter ce groupe ?">Quitter le groupe</button>';
      else if (g.myStatus === 'PENDING') action = '<button type="button" class="btn btn-outline btn-sm" data-act="leave" data-id="' + esc(g.id) + '">Annuler ma demande</button>';
      else if (g.status === 'OPEN' && g.placesLeft > 0 && !['REFUSED'].includes(g.myStatus)) {
        action = `<details><summary>Demander à rejoindre</summary><form class="gp-form" data-form="join" data-id="${esc(g.id)}"><label>Un mot pour le mentor (facultatif)<textarea name="message" rows="2" maxlength="600" placeholder="Votre niveau, ce que vous souhaitez préparer…"></textarea></label><button type="submit" class="btn btn-primary btn-sm">Envoyer ma demande</button></form></details>`;
      } else if (g.placesLeft === 0 && g.status === 'OPEN') action = '<p class="gp-meta">Groupe complet.</p>';
    }
    return `<article class="gp-card">
      <h3>${esc(g.title)}</h3>
      <div class="gp-tags">
        ${g.domain ? `<span class="gp-tag">${esc(g.domain)}</span>` : ''}
        <span class="gp-tag ${g.status === 'OPEN' ? 'is-ok' : 'is-off'}">${esc(STATUS_LABEL[g.status] || g.status)}</span>
        ${my ? `<span class="gp-tag ${my[1]}">${my[0]}</span>` : ''}
      </div>
      ${g.description ? `<p>${esc(g.description)}</p>` : ''}
      <p class="gp-meta">Mentor : <strong>${esc(g.mentor.fullName)}</strong> · ${esc(g.activeCount)} / ${esc(g.capacity)} places prises</p>
      ${g.myStatus === 'ACTIVE' || g.canManage ? `<div><strong class="gp-meta">Séances à venir</strong>${sessionList(g)}</div>` : ''}
      ${action ? `<div class="gp-actions">${action}</div>` : ''}
      ${g.canManage ? manager(g) : ''}
    </article>`;
  }

  function createBox() {
    const box = $('gpCreate');
    if (!state.data.canCreate) { box.hidden = true; return; }
    const mentorField = state.data.isPresident
      ? `<label>Mentor qui animera le groupe *<select name="mentorId" required><option value="">Choisir…</option>${state.mentors.map((m) => `<option value="${esc(m.id)}">${esc(m.fullName)}</option>`).join('')}</select></label>` : '';
    box.hidden = false;
    box.innerHTML = `<h2 id="gpCreateTitle">Créer un groupe</h2>
      <details><summary>Ouvrir le formulaire</summary>
      <form class="gp-form" data-form="create" style="margin-top:0.7rem;">
        ${mentorField}
        <label>Titre *<input name="title" required minlength="3" maxlength="120" placeholder="Ex. : Préparation au concours d'ingénieur"></label>
        <div class="gp-row">
          <label>Domaine<input name="domain" maxlength="100" placeholder="Ex. : Ingénierie"></label>
          <label>Nombre de places<input type="number" name="capacity" min="2" max="50" value="10"></label>
        </div>
        <label>Description<textarea name="description" rows="3" maxlength="1500" placeholder="Objectif du groupe, rythme des séances, public visé…"></textarea></label>
        <button type="submit" class="btn btn-primary btn-sm">Créer le groupe</button>
      </form></details>`;
  }

  function render() {
    const groups = state.data.groups;
    const mine = groups.filter((g) => g.canManage || ['ACTIVE', 'PENDING'].includes(g.myStatus));
    const open = groups.filter((g) => !mine.includes(g) && g.status === 'OPEN');
    $('gpMine').hidden = !mine.length;
    $('gpMineGrid').innerHTML = mine.map(card).join('');
    $('gpOpen').hidden = !open.length;
    $('gpOpenGrid').innerHTML = open.map(card).join('');
    $('gpEmpty').hidden = Boolean(mine.length || open.length);
    createBox();
  }

  function showAuth(html) {
    const box = $('gpAuth');
    box.hidden = false;
    box.innerHTML = html;
    ['gpCreate', 'gpMine', 'gpOpen', 'gpEmpty'].forEach((id) => { $(id).hidden = true; });
  }

  async function load() {
    $('gpAuth').hidden = true;
    if (!window.Api?.isLoggedIn?.()) {
      showAuth('<strong>Connectez-vous pour voir les groupes.</strong><p style="margin:0.4rem 0 0.7rem;">Les groupes de mentorat sont réservés aux adhérents du club.</p><a class="btn btn-primary btn-sm" href="login.html?redirect=groupes.html">Se connecter</a>');
      return;
    }
    try {
      state.data = (await api('')).data;
      if (state.data.isPresident && !state.mentors.length) {
        try { state.mentors = (await window.Api.request('/mentoring/mentors')).data || []; } catch (_) { state.mentors = []; }
      }
      render();
    } catch (error) {
      if (error.status === 403) showAuth('<strong>Les groupes sont réservés aux adhérents.</strong><p style="margin:0.4rem 0 0.7rem;">Déposez votre demande d\'adhésion depuis « Mon espace » pour rejoindre un groupe.</p><a class="btn btn-primary btn-sm" href="profile.html">Mon espace</a>');
      else if (error.status === 401) showAuth('<strong>Votre session a expiré.</strong><p style="margin:0.4rem 0 0.7rem;">Reconnectez-vous pour continuer.</p><a class="btn btn-primary btn-sm" href="login.html?redirect=groupes.html">Se connecter</a>');
      else flash('Les groupes sont momentanément indisponibles. Réessayez dans quelques instants.', 'error');
    }
  }

  function init() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      if (b.dataset.confirm && !window.confirm(b.dataset.confirm)) return;
      const id = b.dataset.id;
      if (b.dataset.act === 'decide') run(() => api(`/${id}/members/${b.dataset.member}/decision`, send('POST', { decision: b.dataset.decision })), 'Décision enregistrée');
      else if (b.dataset.act === 'leave') run(() => api(`/${id}/leave`, send('POST')), 'C\'est noté');
      else if (b.dataset.act === 'status') run(() => api(`/${id}`, send('PUT', { status: b.dataset.status })), 'Groupe mis à jour');
    });
    document.addEventListener('submit', (e) => {
      const f = e.target.closest('form[data-form]');
      if (!f) return;
      e.preventDefault();
      const id = f.dataset.id;
      const v = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
      if (f.dataset.form === 'join') run(() => api(`/${id}/join`, send('POST', { message: v('message') || null })), 'Demande envoyée : le mentor vous répondra.');
      else if (f.dataset.form === 'settings') run(() => api(`/${id}`, send('PUT', { capacity: Number(v('capacity')) })), 'Réglages enregistrés');
      else if (f.dataset.form === 'session') {
        const startsAt = new Date(v('startsAt'));
        if (Number.isNaN(startsAt.getTime())) { flash('Date invalide', 'error'); return; }
        run(() => api(`/${id}/sessions`, send('POST', { startsAt: startsAt.toISOString(), durationMinutes: Number(v('durationMinutes')) || 60, topic: v('topic') || null })), 'Séance planifiée : les membres sont prévenus.');
      } else if (f.dataset.form === 'create') {
        const body = { title: v('title'), domain: v('domain') || null, description: v('description') || null, capacity: Number(v('capacity')) || 10 };
        if (f.elements.mentorId) body.mentorId = v('mentorId');
        run(() => api('', send('POST', body)), 'Groupe créé');
      }
    });
    load();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
