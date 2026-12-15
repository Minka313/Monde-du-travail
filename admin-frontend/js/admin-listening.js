/**
 * Admin — « Écoutez » : les messages que les jeunes écrivent à la Présidence depuis leur espace.
 * On répond dans le fil (le jeune reçoit une notification), puis on clôt la conversation.
 * Réservé à la Présidence : ces échanges peuvent être personnels.
 */
(function () {
  'use strict';

  const STATUS = { OPEN: ['À traiter', 'badge-warning'], ANSWERED: ['Répondu', 'badge-success'], CLOSED: ['Clos', 'badge-secondary'] };
  const state = { status: 'OPEN', threads: [], counts: {}, openId: null, thread: null };

  const esc = (value) => window.AdminPages.escapeHtml(value == null ? '' : value);
  const toast = (message, type) => window.AdminPages.showToast(message, type);
  const when = (v) => new Date(v).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const rerender = () => window.AdminPages.loadPage('ecoute', true);

  function row(t) {
    const [label, cls] = STATUS[t.status] || STATUS.OPEN;
    return `
      <button type="button" class="card" data-ec-open="${esc(t.id)}" style="display:block;width:100%;text-align:left;margin-bottom:0.6rem;padding:0.9rem 1.1rem;cursor:pointer;${t.unread ? 'border-left:4px solid #f5a623;' : ''}">
        <div style="display:flex;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;align-items:center;">
          <div style="min-width:0;">
            <strong>${esc(t.author?.fullName || 'Un membre')}</strong>
            <span style="color:#64748b;font-size:0.82rem;"> · ${t.author?.member ? 'adhérent·e' : 'compte gratuit'} · ${esc(t.topicLabel)}</span>
          </div>
          <div style="display:flex;gap:0.5rem;align-items:center;">
            ${t.unread ? `<span class="badge badge-danger">${t.unread} non lu${t.unread > 1 ? 's' : ''}</span>` : ''}
            <span class="badge ${cls}">${esc(label)}</span>
            <span style="color:#64748b;font-size:0.8rem;">${esc(when(t.lastMessageAt))}</span>
          </div>
        </div>
        <p style="margin:0.4rem 0 0;color:#475569;font-size:0.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.preview)}</p>
      </button>`;
  }

  function threadView() {
    const t = state.thread;
    const [label, cls] = STATUS[t.status] || STATUS.OPEN;
    return `
      <div class="card">
        <div class="card-header" style="flex-wrap:wrap;gap:0.75rem;">
          <div>
            <button type="button" class="btn btn-sm btn-ghost" data-ec-back>← Toutes les conversations</button>
            <h2 style="margin:0.5rem 0 0.2rem;">${esc(t.author?.fullName || 'Un membre')}</h2>
            <p style="margin:0;font-size:0.85rem;color:#64748b;">${esc(t.topicLabel)}${t.author?.email ? ` · ${esc(t.author.email)}` : ''} · <span class="badge ${cls}">${esc(label)}</span></p>
          </div>
          <div>
            ${t.status === 'CLOSED'
    ? '<button type="button" class="btn btn-secondary" data-ec-status="OPEN">Rouvrir</button>'
    : '<button type="button" class="btn btn-secondary" data-ec-status="CLOSED">✔ Clore la conversation</button>'}
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:0.6rem;margin:1rem 0;">
          ${t.messages.map((m) => `
            <div style="max-width:80%;align-self:${m.fromStaff ? 'flex-end' : 'flex-start'};padding:0.7rem 0.95rem;border-radius:14px;background:${m.fromStaff ? '#0f2b46' : '#f1f5f9'};color:${m.fromStaff ? '#fff' : '#0f172a'};white-space:pre-wrap;overflow-wrap:anywhere;">${esc(m.body)}<div style="font-size:0.72rem;opacity:0.7;margin-top:0.3rem;white-space:normal;">${m.fromStaff ? 'Le club' : esc(t.author?.fullName || 'Le jeune')} · ${esc(when(m.createdAt))}</div>
            </div>`).join('')}
        </div>
        <form id="ec-reply" style="display:flex;flex-direction:column;gap:0.5rem;">
          <label for="ec-reply-text" style="font-weight:600;">Votre réponse <span style="font-weight:400;color:#64748b;">(le jeune est prévenu par notification)</span></label>
          <textarea id="ec-reply-text" class="form-input" rows="4" maxlength="2000" placeholder="Écrivez avec bienveillance : le jeune vous lira dans son espace." style="width:100%;"></textarea>
          <div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary" id="ec-send">Envoyer la réponse</button></div>
        </form>
      </div>`;
  }

  async function render() {
    if (state.openId) {
      try {
        state.thread = (await window.AdminApi.request(`/listening/threads/${encodeURIComponent(state.openId)}`)).data;
        return threadView();
      } catch (error) {
        state.openId = null;
        toast(error.message || 'Conversation introuvable', 'error');
      }
    }
    const res = await window.AdminApi.request(`/listening/admin/threads?status=${encodeURIComponent(state.status)}`);
    state.threads = res.data?.threads || [];
    state.counts = res.data?.counts || {};
    const tabs = Object.entries(STATUS).map(([key, [label]]) => `<button type="button" class="vz-period${key === state.status ? ' is-active' : ''}" data-ec-status-tab="${key}">${esc(label)}${state.counts[key] ? ` (${state.counts[key]})` : ''}</button>`).join('');
    return `
      <div class="card">
        <div class="card-header" style="flex-wrap:wrap;gap:0.75rem;">
          <div>
            <h2 style="margin:0 0 0.25rem;">🗨️ Écoute</h2>
            <p style="margin:0;font-size:0.85rem;color:#64748b;">Les messages que les jeunes écrivent à la Présidence depuis « Parler au club ». Répondez dans le fil : ils sont prévenus. Ces échanges sont privés.</p>
          </div>
          <div class="vz-filters" role="group" aria-label="Statut">${tabs}</div>
        </div>
      </div>
      ${state.threads.length ? state.threads.map(row).join('') : `<div class="empty-state">${state.status === 'OPEN' ? 'Aucun message en attente. 🎉' : 'Aucune conversation dans cette catégorie.'}</div>`}`;
  }

  function bind() {
    document.querySelectorAll('[data-ec-status-tab]').forEach((b) => b.addEventListener('click', () => { state.status = b.dataset.ecStatusTab; rerender(); }));
    document.querySelectorAll('[data-ec-open]').forEach((b) => b.addEventListener('click', () => { state.openId = b.dataset.ecOpen; rerender(); }));
    document.querySelector('[data-ec-back]')?.addEventListener('click', () => { state.openId = null; rerender(); });
    document.querySelectorAll('[data-ec-status]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await window.AdminApi.request(`/listening/admin/threads/${encodeURIComponent(state.openId)}`, { method: 'PATCH', body: JSON.stringify({ status: b.dataset.ecStatus }) });
        toast(b.dataset.ecStatus === 'CLOSED' ? 'Conversation close' : 'Conversation rouverte', 'success');
        rerender();
      } catch (error) { b.disabled = false; toast(error.message || 'Action impossible', 'error'); }
    }));
    document.getElementById('ec-reply')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = document.getElementById('ec-reply-text').value.trim();
      if (text.length < 10) { toast('Écrivez au moins 10 caractères.', 'warning'); return; }
      const btn = document.getElementById('ec-send');
      btn.disabled = true;
      try {
        await window.AdminApi.request(`/listening/threads/${encodeURIComponent(state.openId)}/messages`, { method: 'POST', body: JSON.stringify({ message: text }) });
        toast('Réponse envoyée : le jeune est prévenu', 'success');
        rerender();
      } catch (error) { btn.disabled = false; toast(error.message || 'Envoi impossible', 'error'); }
    });
  }

  window.AdminListening = { render, bind };
})();
