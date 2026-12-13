/**
 * Suivi d'un mentorat par objectifs : composant partagé (profil du mentoré, espace mentor, administration).
 *   MentorshipGoals.mount(container, { request, mentorshipId, onChange })
 * request(endpoint, options) : client API authentifié (Api.request ou AdminApi.request), renvoie { success, data }.
 * Les droits sont décidés par le serveur : le composant affiche seulement ce qu'il autorise (canEdit, readOnly).
 */
(function () {
  'use strict';

  const BASE = '/mentorship-goals';
  const STATUS = { TODO: ['À faire', 'todo'], DOING: ['En cours', 'doing'], DONE: ['Atteint', 'done'] };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const frDate = (v) => new Date(v).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

  const STYLE = `
.mg { display: grid; gap: 0.7rem; font-size: 0.92rem; color: inherit; }
.mg * { box-sizing: border-box; }
.mg-head { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; flex-wrap: wrap; }
.mg-head strong { font-size: 1rem; }
.mg-count { font-size: 0.82rem; opacity: 0.75; }
.mg-goal { border: 1px solid #e2e8f0; border-radius: 12px; padding: 0.8rem 0.9rem; background: rgba(248, 250, 252, 0.7); display: grid; gap: 0.5rem; }
.mg-goal-top { display: flex; align-items: flex-start; gap: 0.5rem; justify-content: space-between; }
.mg-title { margin: 0; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
.mg-desc { margin: 0; opacity: 0.8; line-height: 1.5; white-space: pre-line; overflow-wrap: anywhere; }
.mg-meta { display: flex; flex-wrap: wrap; gap: 0.4rem 0.8rem; font-size: 0.8rem; opacity: 0.8; align-items: center; }
.mg-badge { display: inline-block; padding: 0.12rem 0.55rem; border-radius: 999px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
.mg-badge-todo { background: #e2e8f0; color: #334155; }
.mg-badge-doing { background: #fef3c7; color: #92400e; }
.mg-badge-done { background: #dcfce7; color: #166534; }
.mg-bar { height: 8px; border-radius: 99px; background: #e2e8f0; overflow: hidden; }
.mg-bar > span { display: block; height: 100%; background: #10b981; transition: width 0.25s ease; }
.mg-steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.2rem; }
.mg-step { display: flex; align-items: center; gap: 0.5rem; min-height: 36px; }
.mg-step label { flex: 1; display: flex; align-items: center; gap: 0.55rem; cursor: pointer; line-height: 1.4; overflow-wrap: anywhere; }
.mg-step input[type="checkbox"] { width: 20px; height: 20px; flex: none; accent-color: #10b981; }
.mg-step.is-done label span { text-decoration: line-through; opacity: 0.6; }
.mg-readonly .mg-step label { cursor: default; }
.mg-btn { font: inherit; font-size: 0.82rem; font-weight: 600; padding: 0.35rem 0.7rem; min-height: 36px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #0f2b46; cursor: pointer; }
.mg-btn:hover { background: #f1f5f9; }
.mg-btn-primary { background: #0f2b46; border-color: #0f2b46; color: #fff; }
.mg-btn-primary:hover { background: #1a3f5f; }
.mg-btn-link { border: none; background: none; padding: 0.2rem 0.4rem; min-height: 32px; color: inherit; opacity: 0.65; }
.mg-btn-link:hover { opacity: 1; background: none; text-decoration: underline; }
.mg-actions { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
.mg-add-step { display: flex; gap: 0.4rem; }
.mg-input, .mg-textarea { font: inherit; width: 100%; padding: 0.5rem 0.65rem; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; min-height: 40px; }
.mg-textarea { resize: vertical; }
.mg-form { border: 1px dashed #94a3b8; border-radius: 12px; padding: 0.8rem; display: grid; gap: 0.5rem; }
.mg-form label { display: grid; gap: 0.25rem; font-weight: 600; font-size: 0.85rem; }
.mg-form small { font-weight: 400; opacity: 0.7; }
.mg-empty { margin: 0; opacity: 0.75; line-height: 1.5; }
.mg-error { color: #b91c1c; font-size: 0.85rem; margin: 0; }
.mg-note { margin: 0; font-size: 0.82rem; opacity: 0.75; }
[data-theme="dark"] .mg-goal { background: rgba(20, 32, 46, 0.7); border-color: #26364a; }
[data-theme="dark"] .mg-btn { background: #14202e; border-color: #3a4d63; color: #e2e8f0; }
[data-theme="dark"] .mg-btn-primary { background: #f5a623; border-color: #f5a623; color: #0f2b46; }
[data-theme="dark"] .mg-bar { background: #26364a; }
@media (prefers-reduced-motion: reduce) { .mg-bar > span { transition: none; } }`;

  function injectStyle() {
    if (document.getElementById('mgStyle')) return;
    const el = document.createElement('style');
    el.id = 'mgStyle';
    el.textContent = STYLE;
    document.head.appendChild(el);
  }

  function mount(container, { request, mentorshipId, onChange }) {
    injectStyle();
    const state = { goals: [], readOnly: false, error: '', adding: false, busy: false, loaded: false };
    const api = (path, options = {}) => request(`${BASE}${path}`, options);
    const send = (method, body) => ({ method, body: JSON.stringify(body || {}) });

    async function load() {
      try {
        const { data } = await api(`/mentorships/${encodeURIComponent(mentorshipId)}`);
        state.goals = data.goals;
        state.readOnly = data.readOnly;
        state.loaded = true;
        state.error = '';
      } catch (error) {
        state.error = error.message || 'Chargement impossible';
      }
      render();
    }

    /** Remplace un objectif par sa nouvelle version renvoyée par le serveur */
    function replace(goal) {
      state.goals = state.goals.map((g) => (g.id === goal.id ? goal : g));
      render();
      if (onChange) onChange(state.goals);
    }

    async function act(fn) {
      if (state.busy) return;
      state.busy = true;
      try {
        await fn();
        state.error = '';
      } catch (error) {
        state.error = error.message || 'Action impossible';
        render();
      } finally {
        state.busy = false;
      }
    }

    function goalHtml(g) {
      const [label, tone] = STATUS[g.status] || STATUS.TODO;
      const ro = state.readOnly;
      return `
        <article class="mg-goal" data-goal="${esc(g.id)}">
          <div class="mg-goal-top">
            <h4 class="mg-title">${esc(g.title)}</h4>
            <span class="mg-badge mg-badge-${tone}">${esc(label)}</span>
          </div>
          ${g.description ? `<p class="mg-desc">${esc(g.description)}</p>` : ''}
          <div class="mg-meta">
            ${g.targetDate ? `<span>📅 d'ici le ${esc(frDate(g.targetDate))}</span>` : ''}
            ${g.stepsTotal ? `<span>${g.stepsDone}/${g.stepsTotal} étape${g.stepsTotal > 1 ? 's' : ''}</span>` : ''}
            ${g.completedAt ? `<span>✅ atteint le ${esc(frDate(g.completedAt))}</span>` : ''}
          </div>
          ${g.stepsTotal ? `<div class="mg-bar" role="progressbar" aria-label="Progression de l'objectif" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${g.percent}"><span style="width:${g.percent}%"></span></div>` : ''}
          <ul class="mg-steps">${g.steps.map((s) => `
            <li class="mg-step${s.done ? ' is-done' : ''}">
              <label><input type="checkbox" data-step="${esc(s.id)}"${s.done ? ' checked' : ''}${ro ? ' disabled' : ''}><span>${esc(s.title)}</span></label>
              ${ro ? '' : `<button type="button" class="mg-btn mg-btn-link" data-del-step="${esc(s.id)}" aria-label="Retirer l'étape « ${esc(s.title)} »">✕</button>`}
            </li>`).join('')}</ul>
          ${ro ? '' : `
          <form class="mg-add-step" data-add-step="${esc(g.id)}">
            <input class="mg-input" name="title" minlength="3" maxlength="200" required placeholder="Ajouter une étape" aria-label="Nouvelle étape de « ${esc(g.title)} »">
            <button type="submit" class="mg-btn">Ajouter</button>
          </form>
          <div class="mg-actions">
            ${!g.stepsTotal && g.status !== 'DONE' ? `<button type="button" class="mg-btn" data-status="DONE" data-goal-id="${esc(g.id)}">✓ Marquer comme atteint</button>` : ''}
            ${!g.stepsTotal && g.status === 'DONE' ? `<button type="button" class="mg-btn" data-status="DOING" data-goal-id="${esc(g.id)}">Rouvrir</button>` : ''}
            ${!g.stepsTotal && g.status === 'TODO' ? `<button type="button" class="mg-btn" data-status="DOING" data-goal-id="${esc(g.id)}">Commencer</button>` : ''}
            ${g.canEdit ? `<button type="button" class="mg-btn mg-btn-link" data-edit="${esc(g.id)}">Modifier</button><button type="button" class="mg-btn mg-btn-link" data-del-goal="${esc(g.id)}">Supprimer</button>` : ''}
          </div>`}
        </article>`;
    }

    function formHtml() {
      return `
        <form class="mg-form" data-new-goal>
          <label>Objectif
            <input class="mg-input" name="title" minlength="3" maxlength="200" required placeholder="Ex. : choisir ma filière après le bac">
          </label>
          <label>Pour quand ? <small>(facultatif)</small>
            <input class="mg-input" type="date" name="targetDate">
          </label>
          <label>Étapes <small>(une par ligne, facultatif)</small>
            <textarea class="mg-textarea" name="steps" rows="3" maxlength="2000" placeholder="Passer le test d'orientation&#10;Lire trois fiches métiers&#10;Parler à un professionnel"></textarea>
          </label>
          <div class="mg-actions">
            <button type="submit" class="mg-btn mg-btn-primary">Enregistrer l'objectif</button>
            <button type="button" class="mg-btn" data-cancel-new>Annuler</button>
          </div>
        </form>`;
    }

    function render() {
      const done = state.goals.filter((g) => g.status === 'DONE').length;
      container.innerHTML = `
        <section class="mg${state.readOnly ? ' mg-readonly' : ''}" aria-label="Objectifs du mentorat">
          <div class="mg-head">
            <strong>🎯 Objectifs du mentorat</strong>
            ${state.goals.length ? `<span class="mg-count">${done}/${state.goals.length} atteint${done > 1 ? 's' : ''}</span>` : ''}
          </div>
          ${state.error ? `<p class="mg-error" role="alert">${esc(state.error)}</p>` : ''}
          ${state.readOnly ? '<p class="mg-note">Accompagnement terminé : les objectifs restent consultables.</p>' : ''}
          ${!state.loaded ? '<p class="mg-note"><button type="button" class="mg-btn" data-retry>Réessayer</button></p>' : state.goals.length ? state.goals.map(goalHtml).join('') : `<p class="mg-empty">${state.readOnly ? 'Aucun objectif n\'avait été fixé.' : 'Aucun objectif pour le moment. Fixez ensemble un premier objectif, même petit : il rend l\'accompagnement concret.'}</p>`}
          ${!state.loaded || state.readOnly ? '' : state.adding ? formHtml() : '<div class="mg-actions"><button type="button" class="mg-btn mg-btn-primary" data-new>+ Ajouter un objectif</button></div>'}
        </section>`;
      if (state.adding) container.querySelector('[data-new-goal] input[name="title"]')?.focus();
    }

    container.addEventListener('change', (e) => {
      const box = e.target.closest('input[data-step]');
      if (!box) return;
      act(async () => replace((await api(`/steps/${encodeURIComponent(box.dataset.step)}`, send('PUT', { done: box.checked }))).data));
      box.disabled = true;
    });

    container.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.retry !== undefined) { load(); return; }
      if (t.dataset.new !== undefined) { state.adding = true; render(); return; }
      if (t.dataset.cancelNew !== undefined) { state.adding = false; render(); return; }
      if (t.dataset.status) {
        act(async () => replace((await api(`/${encodeURIComponent(t.dataset.goalId)}`, send('PUT', { status: t.dataset.status }))).data));
      } else if (t.dataset.delStep) {
        act(async () => replace((await api(`/steps/${encodeURIComponent(t.dataset.delStep)}`, { method: 'DELETE' })).data));
      } else if (t.dataset.delGoal) {
        if (!window.confirm('Supprimer cet objectif et ses étapes ?')) return;
        act(async () => {
          await api(`/${encodeURIComponent(t.dataset.delGoal)}`, { method: 'DELETE' });
          state.goals = state.goals.filter((g) => g.id !== t.dataset.delGoal);
          render();
          if (onChange) onChange(state.goals);
        });
      } else if (t.dataset.edit) {
        const goal = state.goals.find((g) => g.id === t.dataset.edit);
        const title = window.prompt('Modifier l\'objectif :', goal.title);
        if (title === null || title.trim() === goal.title) return;
        act(async () => replace((await api(`/${encodeURIComponent(goal.id)}`, send('PUT', { title: title.trim() }))).data));
      }
    });

    container.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target;
      if (form.dataset.addStep) {
        const input = form.elements.title;
        act(async () => replace((await api(`/${encodeURIComponent(form.dataset.addStep)}/steps`, send('POST', { title: input.value.trim() }))).data));
      } else if (form.matches('[data-new-goal]')) {
        const steps = form.elements.steps.value.split('\n').map((s) => s.trim()).filter(Boolean);
        const body = { title: form.elements.title.value.trim(), steps };
        if (form.elements.targetDate.value) body.targetDate = form.elements.targetDate.value;
        act(async () => {
          const { data } = await api(`/mentorships/${encodeURIComponent(mentorshipId)}`, send('POST', body));
          state.goals.push(data);
          state.adding = false;
          render();
          if (onChange) onChange(state.goals);
        });
      }
    });

    container.innerHTML = '<p class="mg-note" role="status">Chargement des objectifs…</p>';
    load();
  }

  window.MentorshipGoals = { mount };
})();
