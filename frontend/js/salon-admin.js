/**
 * Salon : fenêtres d'administration des groupes (création, membres et demandes, admins de groupe, réglages, rencontres).
 * Chargé avec salon.js ; il reçoit ses outils par SalonAdmin.attach(ctx). Les droits réels sont ceux du serveur :
 * un bouton affiché ici n'ouvre rien que l'API n'autorise pas.
 */
(function () {
  'use strict';
  let ctx = null;
  const need = () => { if (!ctx) throw new Error('Salon non initialisé'); return ctx; };

  function modal(html, label, wide) {
    document.getElementById('slModal')?.remove();
    const { esc } = need();
    const overlay = document.createElement('div');
    overlay.className = 'sl-overlay';
    overlay.id = 'slModal';
    overlay.innerHTML = `<div class="sl-modal${wide ? ' sl-modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(label)}"><button type="button" class="sl-modal-close" data-close aria-label="Fermer">&times;</button>${html}</div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('[data-close]')) overlay.remove(); });
    return overlay;
  }

  /**
   * Recherche de personnes à ajouter. `onPick(person)` est appelé au clic ; `exclude()` donne les identifiants déjà pris.
   * La Présidence et les administrateurs voient toute la liste ; un admin de groupe cherche par nom (2 lettres minimum).
   */
  function searchPeople(box, { channelId, onPick, exclude, overseer }) {
    const { api, esc, hue, initials } = need();
    box.innerHTML = `<input type="search" class="sl-search" placeholder="${overseer ? 'Rechercher une personne…' : 'Tapez au moins 2 lettres d\'un nom…'}" aria-label="Rechercher une personne"><div class="sl-pick-list" style="margin-top:.4rem"></div>`;
    const list = box.querySelector('.sl-pick-list');
    const input = box.querySelector('input');
    let timer = null; let seq = 0; let found = [];
    const draw = () => {
      const taken = new Set(exclude());
      const rows = found.filter((p) => !taken.has(p.id));
      list.innerHTML = rows.length ? rows.map((p) => `<div class="sl-pick"><span class="sl-avatar" style="--h:${hue(p.name)}">${esc(initials(p.name))}</span><span style="flex:1">${esc(p.name)}${p.free ? ' <span class="sl-tag is-free">compte gratuit</span>' : ''}</span><button type="button" class="sl-mbtn" data-pick="${esc(p.id)}">Ajouter</button></div>`).join('')
        : `<p class="sl-hint" style="padding:.4rem">${input.value.trim().length < 2 && !overseer ? 'Tapez le nom de la personne.' : 'Aucune personne trouvée.'}</p>`;
      list.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { onPick(found.find((p) => p.id === b.dataset.pick)); draw(); }));
    };
    const run = async () => {
      const mine = ++seq;
      const term = input.value.trim();
      if (!overseer && term.length < 2) { found = []; draw(); return; }
      try {
        const qs = `search=${encodeURIComponent(term)}${channelId ? `&channelId=${encodeURIComponent(channelId)}` : ''}`;
        const { data } = await api(`/candidates?${qs}`);
        if (mine === seq) { found = data; draw(); }
      } catch (_) { /* nouvel essai à la prochaine frappe */ }
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    run();
    return { refresh: draw };
  }

  // ===== Création =====

  function openCreate() {
    const { api, json, esc, toast, state, reload } = need();
    const overseer = state.isOverseer;
    const overlay = modal(`<h3>Nouveau groupe</h3>
      <form id="slCreate" class="sl-create">
        <label>Nom<input name="name" maxlength="60" required placeholder="Ex. : Préparer le concours de l'ENA"></label>
        <label>Description <small>(facultatif)</small><input name="description" maxlength="200" placeholder="À quoi sert ce groupe ?"></label>
        <div class="sl-two" style="display:grid;grid-template-columns:1fr 1fr;gap:.75rem">
          <label>Domaine <small>(facultatif)</small><input name="domain" maxlength="100" placeholder="Ex. : Concours, Santé…"></label>
          <label>Places <small>(facultatif)</small><input name="capacity" type="number" min="2" max="500" placeholder="Illimité"></label>
        </div>
        <fieldset class="sl-kinds">
          <legend>Qui peut le voir et y entrer ?</legend>
          <label class="sl-kind"><input type="radio" name="kind" value="LISTED" checked><span><strong>👥 Proposé</strong><small>Visible de tous les comptes, même gratuits. On y entre sur demande, validée par les admins du groupe.</small></span></label>
          <label class="sl-kind"><input type="radio" name="kind" value="HIDDEN"><span><strong>🔒 Caché</strong><small>Invisible pour les autres : seules les personnes que vous invitez le voient.</small></span></label>
          ${overseer ? `<label class="sl-kind"><input type="radio" name="kind" value="OPEN"><span><strong>💬 Ouvert à tous les adhérents</strong><small>Tous les adhérents lisent et écrivent.</small></span></label>
          <label class="sl-kind"><input type="radio" name="kind" value="NEWS"><span><strong>📣 Annonces</strong><small>Tous lisent, y compris les comptes gratuits ; seul le bureau écrit.</small></span></label>` : ''}
        </fieldset>
        <div id="slPeople">
          <p class="sl-hint">${overseer ? 'Choisissez les personnes à inviter, et celles qui administreront le groupe (demandes, membres, messages).' : 'Vous administrerez ce groupe. Vous pouvez inviter des personnes maintenant ou plus tard.'}</p>
          <div id="slChosen" class="sl-mlist"></div>
          <div id="slSearch"></div>
        </div>
        <div class="sl-modal-actions"><button type="button" class="btn btn-outline" data-close>Annuler</button><button type="submit" class="btn btn-primary">Créer le groupe</button></div>
      </form>`, 'Nouveau groupe', true);
    const form = overlay.querySelector('#slCreate');
    const chosen = new Map(); // id -> { name, admin }
    const drawChosen = () => {
      overlay.querySelector('#slChosen').innerHTML = [...chosen].map(([id, p]) => `<div class="sl-mrow"><span class="sl-mname">${esc(p.name)}</span>
        ${overseer ? `<label class="sl-check"><input type="checkbox" data-admin="${esc(id)}" ${p.admin ? 'checked' : ''}> Admin du groupe</label>` : ''}
        <button type="button" class="sl-mbtn" data-del="${esc(id)}">Retirer</button></div>`).join('');
      overlay.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { chosen.delete(b.dataset.del); drawChosen(); search.refresh(); }));
      overlay.querySelectorAll('[data-admin]').forEach((b) => b.addEventListener('change', () => { chosen.get(b.dataset.admin).admin = b.checked; }));
    };
    const search = searchPeople(overlay.querySelector('#slSearch'), {
      overseer, exclude: () => [...chosen.keys()], onPick: (p) => { chosen.set(p.id, { name: p.name, admin: false }); drawChosen(); },
    });
    form.addEventListener('change', (e) => {
      if (e.target.name !== 'kind') return;
      const grouped = e.target.value === 'LISTED' || e.target.value === 'HIDDEN';
      overlay.querySelector('#slPeople').hidden = !grouped;
      form.querySelector('[name=capacity]').disabled = !grouped;
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const kind = f.get('kind');
      const payload = { name: String(f.get('name')).trim() };
      ['description', 'domain'].forEach((k) => { const v = String(f.get(k) || '').trim(); if (v) payload[k] = v; });
      if (kind === 'NEWS') { payload.visibility = 'OPEN'; payload.staffOnlyPost = true; payload.publicRead = true; payload.icon = '📣'; } else payload.visibility = kind;
      if (kind === 'LISTED' || kind === 'HIDDEN') {
        const capacity = Number(f.get('capacity'));
        if (capacity) payload.capacity = capacity;
        payload.memberIds = [...chosen.keys()];
        if (overseer) payload.adminIds = [...chosen].filter(([, p]) => p.admin).map(([id]) => id);
        if (kind === 'HIDDEN' && !payload.memberIds.length && overseer) { toast('Choisissez au moins une personne pour un groupe caché', 'error'); return; }
      }
      try {
        const { data } = await api('/channels', json('POST', payload));
        overlay.remove();
        await reload(data.id);
        toast(kind === 'HIDDEN' ? 'Groupe caché créé' : 'Groupe créé');
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  // ===== Administration d'un groupe =====

  function openManage(channel) {
    const { esc } = need();
    const grouped = channel.visibility !== 'OPEN';
    const overlay = modal(`<h3>${esc(channel.icon)} ${esc(channel.name)}</h3>
      <div class="sl-tabs" role="tablist">
        ${grouped ? '<button type="button" class="sl-tab is-on" data-tab="members" role="tab">Membres et demandes</button>' : ''}
        <button type="button" class="sl-tab${grouped ? '' : ' is-on'}" data-tab="settings" role="tab">Réglages</button>
        ${grouped ? '<button type="button" class="sl-tab" data-tab="meetings" role="tab">Rencontres</button>' : ''}
      </div><div id="slTabBody"></div>`, `Administrer ${channel.name}`, true);
    const body = overlay.querySelector('#slTabBody');
    const tabs = { members: membersTab, settings: settingsTab, meetings: meetingsTab };
    const show = (name) => {
      overlay.querySelectorAll('.sl-tab').forEach((t) => t.classList.toggle('is-on', t.dataset.tab === name));
      tabs[name](body, channel, overlay);
    };
    overlay.querySelectorAll('.sl-tab').forEach((t) => t.addEventListener('click', () => show(t.dataset.tab)));
    show(grouped ? 'members' : 'settings');
  }

  const STATUS_TAG = { PENDING: '<span class="sl-tag is-wait">En attente</span>', BLOCKED: '<span class="sl-tag is-off">Bloqué</span>' };

  async function membersTab(body, channel) {
    const { api, json, esc, toast, hue, initials, state, reload } = need();
    body.innerHTML = '<p class="sl-loading">Chargement…</p>';
    let info;
    try { info = (await api(`/channels/${encodeURIComponent(channel.id)}/members`)).data; } catch (error) { body.innerHTML = `<p class="sl-error">${esc(error.message)}</p>`; return; }
    const me = state.me.id;
    const row = (m) => {
      const isMe = m.userId === me;
      const acts = [];
      if (m.status === 'PENDING') {
        acts.push(`<button type="button" class="sl-mbtn is-primary" data-d="ACCEPTED" data-m="${esc(m.id)}">Accepter</button>`, `<button type="button" class="sl-mbtn" data-d="REFUSED" data-m="${esc(m.id)}">Refuser</button>`);
      } else if (m.status === 'ACTIVE' && !isMe) {
        if (info.canAppoint) acts.push(m.role === 'ADMIN'
          ? `<button type="button" class="sl-mbtn" data-role="MEMBER" data-u="${esc(m.userId)}">Révoquer admin</button>`
          : `<button type="button" class="sl-mbtn" data-role="ADMIN" data-u="${esc(m.userId)}">Nommer admin</button>`);
        if (m.role !== 'ADMIN' || info.canAppoint) acts.push(`<button type="button" class="sl-mbtn" data-d="REMOVED" data-m="${esc(m.id)}" data-confirm="Retirer ${esc(m.name)} du groupe ?">Retirer</button>`, `<button type="button" class="sl-mbtn is-danger" data-d="BLOCKED" data-m="${esc(m.id)}" data-confirm="Bloquer ${esc(m.name)} ? Elle ne verra plus le groupe et ne pourra plus le demander.">Bloquer</button>`);
      } else if (m.status === 'BLOCKED') acts.push(`<button type="button" class="sl-mbtn" data-d="UNBLOCKED" data-m="${esc(m.id)}">Débloquer</button>`);
      return `<div class="sl-mrow"><span class="sl-avatar" style="--h:${hue(m.name)}">${esc(initials(m.name))}</span>
        <span class="sl-mname">${esc(m.name)}${isMe ? ' (vous)' : ''}${m.message ? `<small>« ${esc(m.message)} »</small>` : ''}</span>
        ${m.role === 'ADMIN' && m.status === 'ACTIVE' ? '<span class="sl-tag is-admin">Admin</span>' : ''}${m.free ? '<span class="sl-tag is-free">gratuit</span>' : ''}${STATUS_TAG[m.status] || ''}
        <span class="sl-macts">${acts.join('')}</span></div>`;
    };
    const pending = info.members.filter((m) => m.status === 'PENDING');
    const active = info.members.filter((m) => m.status === 'ACTIVE');
    const blocked = info.members.filter((m) => m.status === 'BLOCKED');
    body.innerHTML = `
      ${pending.length ? `<div class="sl-section-title">Demandes à examiner (${pending.length})</div><div class="sl-mlist">${pending.map(row).join('')}</div>` : ''}
      <div class="sl-section-title">Membres (${active.length}${info.capacity ? ` / ${info.capacity}` : ''})</div><div class="sl-mlist">${active.map(row).join('') || '<p class="sl-hint">Aucun membre pour le moment.</p>'}</div>
      ${blocked.length ? `<div class="sl-section-title">Personnes bloquées</div><div class="sl-mlist">${blocked.map(row).join('')}</div>` : ''}
      <div class="sl-section-title">Ajouter des personnes</div><div id="slAddBox"></div>
      ${info.canAppoint ? '<p class="sl-hint" style="margin-top:.8rem">Seules la Présidence et les administrateurs nomment ou révoquent les admins d\'un groupe ; la révocation est immédiate.</p>' : ''}`;

    const done = async (message) => { toast(message); await reload(); await membersTab(body, channel); };
    body.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
      b.disabled = true;
      try { await api(`/channels/${encodeURIComponent(channel.id)}/members/${encodeURIComponent(b.dataset.m)}/decision`, json('POST', { decision: b.dataset.d })); await done('Fait'); } catch (error) { toast(error.message, 'error'); b.disabled = false; }
    }));
    body.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', async () => {
      const grant = b.dataset.role === 'ADMIN';
      if (!grant && !confirm('Révoquer les droits d\'admin de cette personne ? Elle reste membre du groupe.')) return;
      b.disabled = true;
      try { await api(`/channels/${encodeURIComponent(channel.id)}/members/${encodeURIComponent(b.dataset.u)}/role`, json('PUT', { role: b.dataset.role })); await done(grant ? 'Admin nommé' : 'Droits d\'admin retirés'); } catch (error) { toast(error.message, 'error'); b.disabled = false; }
    }));
    const taken = () => info.members.filter((m) => m.status !== 'LEFT').map((m) => m.userId);
    searchPeople(body.querySelector('#slAddBox'), {
      channelId: channel.id, overseer: state.isOverseer, exclude: taken,
      onPick: async (p) => {
        try { await api(`/channels/${encodeURIComponent(channel.id)}/members`, json('POST', { userIds: [p.id] })); await done(`${p.name} ajouté(e)`); } catch (error) { toast(error.message, 'error'); }
      },
    });
  }

  function settingsTab(body, channel, overlay) {
    const { api, json, esc, toast, state, reload } = need();
    const overseer = state.isOverseer;
    const grouped = channel.visibility !== 'OPEN';
    const visOptions = [['LISTED', '👥 Proposé : visible de tous, entrée sur demande'], ['HIDDEN', '🔒 Caché : sur invitation seulement']];
    if (overseer) visOptions.push(['OPEN', '💬 Ouvert à tous les adhérents']);
    body.innerHTML = `<form class="sl-form-grid" id="slSettings">
      <label>Nom<input name="name" maxlength="60" required value="${esc(channel.name)}"></label>
      <label>Description<input name="description" maxlength="200" value="${esc(channel.description || '')}"></label>
      <div class="sl-two">
        <label>Domaine<input name="domain" maxlength="100" value="${esc(channel.domain || '')}"></label>
        <label>Icône<input name="icon" maxlength="8" value="${esc(channel.icon)}"></label>
      </div>
      ${grouped ? `<div class="sl-two">
        <label>Places<input name="capacity" type="number" min="2" max="500" placeholder="Illimité" value="${esc(channel.capacity || '')}"></label>
        <label>Visibilité<select name="visibility" ${channel.visibility === 'OPEN' && !overseer ? 'disabled' : ''}>${visOptions.map(([v, l]) => `<option value="${v}" ${v === channel.visibility ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>` : ''}
      ${overseer && !grouped ? `<label class="sl-check"><input type="checkbox" name="staffOnlyPost" ${channel.staffOnlyPost ? 'checked' : ''}> Annonces : seul le bureau écrit</label>
        <label class="sl-check"><input type="checkbox" name="publicRead" ${channel.publicRead ? 'checked' : ''}> Lisible par les comptes gratuits</label>` : ''}
      <div class="sl-modal-actions"><button type="submit" class="btn btn-primary">Enregistrer</button></div>
    </form>
    ${overseer ? `<div class="sl-danger-zone"><strong>Archiver ce salon</strong><p class="sl-hint">Il disparaît de la liste de tout le monde. Les messages sont conservés.</p><button type="button" class="sl-mbtn is-danger" id="slArchive">Archiver</button></div>` : ''}`;
    body.querySelector('#slSettings').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const patch = { name: String(f.get('name')).trim(), description: String(f.get('description') || '').trim() || null, domain: String(f.get('domain') || '').trim() || null, icon: String(f.get('icon') || '').trim() || '💬' };
      if (grouped) {
        patch.capacity = f.get('capacity') ? Number(f.get('capacity')) : null;
        if (f.get('visibility') && f.get('visibility') !== channel.visibility) patch.visibility = f.get('visibility');
      }
      if (overseer && !grouped) { patch.staffOnlyPost = f.has('staffOnlyPost'); patch.publicRead = f.has('publicRead'); }
      try { await api(`/channels/${encodeURIComponent(channel.id)}`, json('PATCH', patch)); await reload(); toast('Réglages enregistrés'); overlay.remove(); } catch (error) { toast(error.message, 'error'); }
    });
    body.querySelector('#slArchive')?.addEventListener('click', async () => {
      if (!confirm(`Archiver « ${channel.name} » ?`)) return;
      try { await api(`/channels/${encodeURIComponent(channel.id)}`, json('PATCH', { isArchived: true })); overlay.remove(); state.current = null; await reload(); toast('Salon archivé'); } catch (error) { toast(error.message, 'error'); }
    });
  }

  function meetingsTab(body, channel) {
    const { api, json, toast } = need();
    const start = new Date(Date.now() + 86400000);
    const local = new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    body.innerHTML = `<p class="sl-hint">Planifiez une rencontre en visio : tous les membres du groupe sont prévenus et peuvent la rejoindre. Pour échanger tout de suite, utilisez le bouton « Appel » du groupe.</p>
      <form class="sl-form-grid" id="slMeeting">
        <div class="sl-two"><label>Date et heure<input type="datetime-local" name="startsAt" required value="${local}"></label><label>Durée (minutes)<input type="number" name="durationMinutes" min="15" max="480" value="60"></label></div>
        <label>Sujet<input name="topic" maxlength="120" placeholder="Ex. : méthode pour les maths du concours"></label>
        <label>Précisions <small>(facultatif)</small><textarea name="description" rows="3" maxlength="1500"></textarea></label>
        <div class="sl-modal-actions"><a class="btn btn-outline" href="reunions.html">Voir les rencontres</a><button type="submit" class="btn btn-primary">Planifier et prévenir les membres</button></div>
      </form>`;
    body.querySelector('#slMeeting').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const payload = { startsAt: new Date(f.get('startsAt')).toISOString(), durationMinutes: Number(f.get('durationMinutes')) || 60 };
      ['topic', 'description'].forEach((k) => { const v = String(f.get(k) || '').trim(); if (v) payload[k] = v; });
      try { const { data } = await api(`/channels/${encodeURIComponent(channel.id)}/meetings`, json('POST', payload)); toast(`Rencontre planifiée : ${data.notified} personne${data.notified > 1 ? 's' : ''} prévenue${data.notified > 1 ? 's' : ''}`); e.target.reset(); } catch (error) { toast(error.message, 'error'); }
    });
  }

  // ===== Fiche d'un groupe (pour les membres) =====

  function openInfo(channel) {
    const { api, json, esc, toast, state, reload } = need();
    const places = channel.capacity ? `${channel.memberCount || 0} / ${channel.capacity} places` : `${channel.memberCount || 0} membre${(channel.memberCount || 0) > 1 ? 's' : ''}`;
    const overlay = modal(`<h3>${esc(channel.icon)} ${esc(channel.name)}</h3>
      ${channel.description ? `<p>${esc(channel.description)}</p>` : ''}
      <p class="sl-hint">${[channel.visibility === 'HIDDEN' ? '🔒 Groupe caché' : '👥 Groupe proposé', channel.domain, places].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="sl-hint">${channel.myRole === 'ADMIN' ? 'Vous administrez ce groupe.' : 'Les admins du groupe gèrent les demandes et les membres.'}</p>
      <div class="sl-modal-actions"><button type="button" class="btn btn-outline" data-close>Fermer</button>
      ${channel.isMember ? '<button type="button" class="btn btn-outline" id="slLeave">Quitter le groupe</button>' : ''}</div>`, channel.name);
    overlay.querySelector('#slLeave')?.addEventListener('click', async () => {
      if (!confirm(`Quitter « ${channel.name} » ? Vous devrez refaire une demande pour revenir.`)) return;
      try { await api(`/channels/${encodeURIComponent(channel.id)}/leave`, json('POST')); overlay.remove(); state.current = null; await reload(); toast('Vous avez quitté le groupe'); } catch (error) { toast(error.message, 'error'); }
    });
  }

  window.SalonAdmin = { attach(context) { ctx = context; }, openCreate, openManage, openInfo };
})();
