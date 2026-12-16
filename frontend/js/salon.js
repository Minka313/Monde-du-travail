/**
 * Salon et groupes (salon.html) : annonces, salons ouverts, groupes sur demande, appels.
 *   Salon.mount(root)
 * Mise en page façon messagerie : la liste et les messages défilent, l'en-tête et la zone de saisie restent en place.
 * Le chat est « en direct » : chaque requête patiente côté serveur jusqu'à l'arrivée d'un message puis se relance
 * (pas de connexion permanente, donc compatible avec l'hébergement). Les droits sont décidés par le serveur : cette page
 * n'affiche que ce qu'il autorise. Tout le texte venant des membres est échappé avant affichage.
 */
(function () {
  'use strict';

  const WAIT_S = 8;
  const LIST_MS = 15000;
  const LAST_KEY = 'lmdt_salon_channel';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const dayLabel = (d) => {
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (dayKey(d) === dayKey(today)) return 'Aujourd\'hui';
    if (dayKey(d) === dayKey(yesterday)) return 'Hier';
    return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  };
  // Liens cliquables : le texte est échappé d'abord, seuls http(s) sont transformés
  const linkify = (text) => esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>');
  const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  const hue = (name) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const safeStore = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* stockage indisponible */ } },
  };

  function mount(root) {
    const api = (path, options) => window.Api.request(`/salon${path}`, options);
    const json = (method, body) => ({ method, body: JSON.stringify(body || {}) });
    const state = {
      channels: [], isStaff: false, isPresident: false, isOverseer: false, isAdherent: true, canCreate: false,
      current: null, messages: [], cursor: null, hasMore: false, replyTo: null, sending: 0,
      me: { id: null, name: 'Moi' }, people: [], mentionMap: new Map(), files: [], uploading: 0, stick: true,
      view: 'list', filter: '', live: 0, liveOk: false, abort: null, call: null,
    };

    function toast(message, type) {
      const el = document.createElement('div');
      el.className = `sl-toast${type === 'error' ? ' sl-toast-error' : ''}`;
      el.setAttribute('role', 'status');
      el.textContent = message;
      document.body.appendChild(el);
      requestAnimationFrame(() => el.classList.add('is-visible'));
      setTimeout(() => { el.classList.remove('is-visible'); setTimeout(() => el.remove(), 300); }, 3500);
    }

    // ===== Démarrage =====

    async function start() {
      let user = null;
      try { user = (await window.Api.auth.me()).data; } catch (error) {
        if (error.status === 401) { window.location.href = `login.html?redirect=${encodeURIComponent('salon.html')}`; return; }
      }
      if (user) state.me = { id: user.id, name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Moi' };
      try { await loadChannels(); } catch (error) {
        root.innerHTML = `<p class="sl-error">${esc(error.message || 'Le Salon est momentanément indisponible')}</p>`;
        return;
      }
      renderShell();
      fitHeight();
      window.addEventListener('resize', fitHeight);
      const wanted = new URLSearchParams(location.search).get('salon');
      const target = state.channels.find((c) => c.slug === wanted) || (window.matchMedia('(max-width: 820px)').matches ? null : defaultChannel());
      if (target) await openChannel(target.id);
      setInterval(() => { if (!document.hidden) refreshChannels(); }, LIST_MS);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshChannels(); startLive(); } });
      window.addEventListener('online', () => { refreshChannels(); startLive(); });
    }

    const defaultChannel = () => {
      const remembered = safeStore.get(LAST_KEY);
      return state.channels.find((c) => c.slug === remembered && c.canRead) || state.channels.find((c) => c.canRead) || state.channels[0];
    };

    async function loadChannels() {
      const { data } = await api('/channels');
      state.channels = data.channels;
      ['isStaff', 'isPresident', 'isOverseer', 'isAdherent', 'canCreate'].forEach((k) => { state[k] = Boolean(data[k]); });
      if (state.current) {
        const fresh = data.channels.find((c) => c.id === state.current.id);
        // Le groupe a disparu ou n'est plus lisible (retrait, blocage, archivage) : retour à la liste
        if (!fresh) { state.current = null; state.messages = []; } else {
          const wasReadable = state.current.canRead;
          state.current = fresh;
          state.call = fresh.call || state.call;
          if (wasReadable !== fresh.canRead) state.needsRedraw = true;
        }
      }
    }

    async function refreshChannels() {
      try {
        await loadChannels();
        renderChannels();
        if (state.needsRedraw || !state.current) { state.needsRedraw = false; if (state.current) await openChannel(state.current.id); else renderMain(); } else { renderHead(); renderCall(); }
      } catch (_) { /* nouvel essai au prochain passage */ }
    }

    // La page ne défile pas : l'application occupe toute la hauteur restante de l'écran
    function fitHeight() {
      const app = root.querySelector('.sl-app');
      if (!app) return;
      const top = app.getBoundingClientRect().top + window.scrollY;
      app.style.setProperty('--sl-h', `${Math.max(window.innerHeight - top - 8, 320)}px`);
    }
    // Recalculé quand la page au-dessus change de hauteur (message d'accueil fermé, police chargée…)
    let fitFrame = 0;
    const fitSoon = () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(fitHeight); };
    if (window.ResizeObserver) new ResizeObserver(fitSoon).observe(document.body);

    // ===== Structure =====

    function renderShell() {
      root.innerHTML = `<div class="sl-app" data-lenis-prevent data-view="${state.view}">
        <aside class="sl-side" aria-label="Salons et groupes">
          <div class="sl-search-wrap"><input type="search" class="sl-filter" id="slFilter" placeholder="Rechercher un salon ou un groupe…" aria-label="Rechercher un salon ou un groupe"></div>
          <nav class="sl-list" id="slChannels"></nav>
          ${state.canCreate ? '<button type="button" class="sl-new" id="slNew">+ Nouveau groupe</button>' : ''}
        </aside>
        <section class="sl-main" aria-live="off">
          <header class="sl-head" id="slHead"></header>
          <div id="slCallBox"></div>
          <div class="sl-scroll" id="slScroll" tabindex="0" aria-label="Messages"></div>
          <button type="button" class="sl-jump" id="slJump" hidden>↓ Nouveaux messages</button>
          <footer class="sl-composer" id="slComposer"></footer>
        </section>
      </div>`;
      renderChannels();
      renderMain();
      root.querySelector('#slNew')?.addEventListener('click', () => window.SalonAdmin?.openCreate());
      root.querySelector('#slFilter').addEventListener('input', (e) => { state.filter = e.target.value.trim().toLowerCase(); renderChannels(); });
      const scroll = root.querySelector('#slScroll');
      scroll.addEventListener('scroll', () => {
        state.stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
        if (state.stick) root.querySelector('#slJump').hidden = true;
      });
      root.querySelector('#slJump').addEventListener('click', () => scrollDown(true));
    }

    function setView(view) {
      state.view = view;
      root.querySelector('.sl-app')?.setAttribute('data-view', view);
    }

    function channelItem(c) {
      const sub = c.visibility === 'OPEN' ? (c.description || '')
        : [c.domain, c.memberCount != null ? `${c.memberCount} membre${c.memberCount > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ');
      const flags = [
        c.visibility === 'HIDDEN' ? '<span class="sl-lock" title="Groupe caché" aria-label="Groupe caché">🔒</span>' : '',
        c.myStatus === 'PENDING' ? '<span class="sl-badge-soft" title="Demande en attente">⏳</span>' : '',
        c.canManage && c.pendingCount ? `<span class="sl-badge" title="Demandes à examiner" aria-label="${c.pendingCount} demandes">${c.pendingCount}</span>` : '',
        c.call ? '<span title="Appel en cours" aria-label="Appel en cours">📞</span>' : '',
        c.unread ? `<span class="sl-badge" aria-label="${c.unread} non lus">${c.unread > 99 ? '99+' : c.unread}</span>` : '',
      ].join('');
      const move = state.isOverseer ? '<span class="sl-move"><button type="button" data-move="-1" aria-label="Monter">▲</button><button type="button" data-move="1" aria-label="Descendre">▼</button></span>' : '';
      return `<div class="sl-row" data-row="${esc(c.id)}"><button type="button" class="sl-channel${state.current?.id === c.id ? ' is-active' : ''}" data-id="${esc(c.id)}">
        <span class="sl-ch-icon" aria-hidden="true">${esc(c.icon)}</span>
        <span class="sl-ch-text"><span class="sl-ch-name">${esc(c.name)}</span>${sub ? `<span class="sl-ch-sub">${esc(sub)}</span>` : ''}</span>${flags}
      </button>${move}</div>`;
    }

    function renderChannels() {
      const box = root.querySelector('#slChannels');
      if (!box) return;
      const term = state.filter;
      const visible = state.channels.filter((c) => !term || `${c.name} ${c.description || ''} ${c.domain || ''}`.toLowerCase().includes(term));
      const open = visible.filter((c) => c.visibility === 'OPEN');
      const mine = visible.filter((c) => c.visibility !== 'OPEN' && c.canRead);
      const discover = visible.filter((c) => c.visibility !== 'OPEN' && !c.canRead);
      let html = '';
      if (open.length) html += `<div class="sl-group-title">Salons</div>${open.map(channelItem).join('')}`;
      if (mine.length) html += `<div class="sl-group-title">Mes groupes</div>${mine.map(channelItem).join('')}`;
      if (discover.length) html += `<div class="sl-group-title">Groupes à rejoindre</div>${discover.map(channelItem).join('')}`;
      if (!html) html = `<p class="sl-hint" style="padding:.6rem">${term ? 'Aucun résultat.' : 'Aucun salon pour le moment.'}</p>`;
      html += '<a class="sl-forum-link" href="forum.html"><span aria-hidden="true">💬</span><span>Forum : questions et entraide</span></a>';
      if (!state.isAdherent) {
        html += '<p class="sl-free-note">Compte gratuit : vous lisez les annonces, vous demandez à entrer dans les groupes et vous participez au forum. <a href="profile.html#accueil">Devenir adhérent</a> ouvre tous les salons.</p>';
      }
      const keep = box.scrollTop;
      box.innerHTML = html;
      box.scrollTop = keep;
      box.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => openChannel(b.dataset.id)));
      box.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); moveChannel(b.closest('[data-row]').dataset.row, Number(b.dataset.move)); }));
      const total = state.channels.reduce((n, c) => n + (c.unread || 0), 0);
      document.title = `${total ? `(${total}) ` : ''}Salon et groupes — Le Monde du Travail`;
    }

    // Remet un salon à sa place (Présidence et administrateurs) : échange avec son voisin de la même rubrique
    async function moveChannel(id, step) {
      const group = (c) => (c.visibility === 'OPEN' ? 0 : (c.canRead ? 1 : 2));
      const target = state.channels.find((c) => c.id === id);
      const peers = state.channels.filter((c) => group(c) === group(target));
      const i = peers.findIndex((c) => c.id === id);
      const j = i + step;
      if (j < 0 || j >= peers.length) return;
      const order = state.channels.map((c) => c.id);
      const a = order.indexOf(peers[i].id); const b = order.indexOf(peers[j].id);
      [order[a], order[b]] = [order[b], order[a]];
      try { await api('/channels/order', json('POST', { ids: order })); await loadChannels(); renderChannels(); } catch (error) { toast(error.message, 'error'); }
    }

    // ===== Salon ouvert =====

    async function openChannel(id) {
      const channel = state.channels.find((c) => c.id === id);
      if (!channel) return;
      state.current = channel;
      state.messages = [];
      state.cursor = null;
      state.replyTo = null;
      state.stick = true;
      state.people = [];
      state.mentionMap = new Map();
      state.files = [];
      state.call = channel.call || null;
      peopleRetry = 0;
      safeStore.set(LAST_KEY, channel.slug);
      setView('chat');
      renderChannels();
      renderMain();
      if (!channel.canRead) { state.live += 1; if (state.abort) state.abort.abort(); return; }
      api(`/channels/${encodeURIComponent(id)}/people`).then((r) => { if (state.current?.id === id) state.people = r.data; }).catch(() => {});
      root.querySelector('#slScroll').innerHTML = '<p class="sl-loading">Chargement des messages…</p>';
      try {
        const { data } = await api(`/channels/${encodeURIComponent(id)}/messages`);
        if (state.current?.id !== id) return;
        state.messages = data.messages;
        state.hasMore = data.hasMore;
        state.cursor = data.serverTime;
        state.call = data.call;
        renderCall();
        renderMessages();
        scrollDown();
        markRead();
      } catch (error) {
        root.querySelector('#slScroll').innerHTML = `<p class="sl-error">${esc(error.message || 'Messages indisponibles')}</p>`;
      }
      startLive();
    }

    // Quelle que soit la situation (lecture, aperçu, sans accès), l'écran principal se redessine d'un bloc
    function renderMain() {
      renderHead();
      renderCall();
      const scroll = root.querySelector('#slScroll');
      const composer = root.querySelector('#slComposer');
      const jump = root.querySelector('#slJump');
      if (!scroll) return;
      jump.hidden = true;
      const c = state.current;
      if (!c) {
        scroll.innerHTML = `<div class="sl-empty"><div>💬</div><strong>Choisissez un salon ou un groupe</strong><p>${state.isAdherent ? 'Les annonces du bureau, les salons ouverts et vos groupes sont dans la liste.' : 'Les annonces et les groupes où demander à entrer sont dans la liste.'}</p></div>`;
        composer.innerHTML = '';
        return;
      }
      if (!c.canRead) { renderJoinPanel(scroll, composer); return; }
      renderMessages();
      renderComposer();
    }

    function renderJoinPanel(scroll, composer) {
      const c = state.current;
      composer.innerHTML = '';
      const places = c.capacity ? `${Math.max(c.capacity - (c.memberCount || 0), 0)} place${c.capacity - (c.memberCount || 0) > 1 ? 's' : ''} restante${c.capacity - (c.memberCount || 0) > 1 ? 's' : ''}` : null;
      const meta = [c.domain, c.memberCount != null ? `${c.memberCount} membre${c.memberCount > 1 ? 's' : ''}` : null, places].filter(Boolean).join(' · ');
      let action;
      if (c.myStatus === 'PENDING') action = '<span class="is-wait">⏳ Demande envoyée : les admins du groupe vous répondront.</span>';
      else if (c.canRequest) {
        action = `<textarea id="slJoinMsg" maxlength="600" placeholder="Présentez-vous en une phrase (facultatif) : pourquoi ce groupe vous intéresse ?"></textarea>
          <button type="button" class="btn btn-primary" id="slJoin">Demander à rejoindre</button>`;
      } else action = '<p>Ce groupe n\'accepte plus de demandes pour le moment.</p>';
      scroll.innerHTML = `<div class="sl-join"><div class="sl-join-icon" aria-hidden="true">${esc(c.icon)}</div><h3>${esc(c.name)}</h3>
        ${c.description ? `<p>${esc(c.description)}</p>` : ''}${meta ? `<p><strong>${esc(meta)}</strong></p>` : ''}
        <p>Les messages sont réservés aux membres. Votre demande est examinée par les admins du groupe.</p>${action}</div>`;
      root.querySelector('#slJoin')?.addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await api(`/channels/${encodeURIComponent(c.id)}/join`, json('POST', { message: root.querySelector('#slJoinMsg').value.trim() || null }));
          toast('Demande envoyée aux admins du groupe');
          await refreshChannels();
        } catch (error) { toast(error.message, 'error'); e.target.disabled = false; }
      });
    }

    function renderHead() {
      const el = root.querySelector('#slHead');
      if (!el) return;
      const c = state.current;
      if (!c) { el.innerHTML = '<div class="sl-head-text"><h2>Salon et groupes</h2></div>'; return; }
      const sub = c.visibility === 'OPEN' ? (c.description || '') : [c.visibility === 'HIDDEN' ? 'Groupe caché' : 'Groupe', c.domain, c.memberCount != null ? `${c.memberCount} membre${c.memberCount > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ');
      const canCall = c.canRead && c.canPost && (!c.staffOnlyPost || c.canManage);
      const showInfo = c.visibility !== 'OPEN' && c.canRead;
      el.innerHTML = `<button type="button" class="sl-back-btn" id="slBack" aria-label="Retour à la liste">‹</button>
        <span class="sl-head-icon" aria-hidden="true">${esc(c.icon)}</span>
        <button type="button" class="sl-head-text${showInfo ? ' is-link' : ''}" id="slTitle"><h2>${esc(c.name)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</button>
        <div class="sl-tools">
          ${canCall ? `<button type="button" class="sl-tool${state.call ? ' is-call' : ''}" id="slCall" title="${state.call ? 'Rejoindre l\'appel en cours' : 'Lancer un appel avec le groupe'}">📞<span class="sl-tool-label">${state.call ? 'Rejoindre' : 'Appel'}</span></button>` : ''}
          ${c.canRead ? `<button type="button" class="sl-tool${c.muted ? ' is-muted' : ''}" id="slBell" title="${c.muted ? 'Réactiver les notifications' : 'Couper les notifications'}" aria-pressed="${c.muted ? 'true' : 'false'}">${c.muted ? '🔕' : '🔔'}</button>` : ''}
          ${c.canManage && c.visibility !== 'OPEN' ? `<button type="button" class="sl-tool" id="slManage" title="Administrer ce groupe">⚙️<span class="sl-tool-label">Gérer${c.pendingCount ? ` (${c.pendingCount})` : ''}</span></button>` : ''}
          ${c.canManage && c.visibility === 'OPEN' && state.isOverseer ? '<button type="button" class="sl-tool" id="slManage" title="Réglages du salon">⚙️<span class="sl-tool-label">Réglages</span></button>' : ''}
        </div>`;
      el.querySelector('#slBack').addEventListener('click', () => { setView('list'); });
      el.querySelector('#slBell')?.addEventListener('click', toggleMute);
      el.querySelector('#slCall')?.addEventListener('click', startCall);
      el.querySelector('#slManage')?.addEventListener('click', () => window.SalonAdmin?.openManage(c));
      if (showInfo) el.querySelector('#slTitle').addEventListener('click', () => window.SalonAdmin?.openInfo(c));
    }

    function renderCall() {
      const box = root.querySelector('#slCallBox');
      if (!box) return;
      const c = state.current;
      const call = state.call;
      if (!c || !c.canRead || !call) { box.innerHTML = ''; return; }
      box.innerHTML = `<div class="sl-call" role="status"><strong>📞 Appel en cours · lancé par ${esc(call.by)}</strong>
        <a href="${esc(call.url)}" target="_blank" rel="noopener noreferrer">Rejoindre</a>
        ${c.canManage || call.by === state.me.name ? '<button type="button" class="is-ghost" id="slEndCall">Terminer pour tous</button>' : ''}</div>`;
      box.querySelector('#slEndCall')?.addEventListener('click', async () => {
        if (!confirm('Terminer cet appel pour tous les participants ?')) return;
        try { await api(`/channels/${encodeURIComponent(c.id)}/call`, { method: 'DELETE' }); state.call = null; renderCall(); renderHead(); } catch (error) { toast(error.message, 'error'); }
      });
    }

    async function startCall() {
      const c = state.current;
      if (state.call) { window.open(state.call.url, '_blank', 'noopener'); return; }
      try {
        const { data } = await api(`/channels/${encodeURIComponent(c.id)}/call`, json('POST'));
        state.call = data;
        renderCall();
        renderHead();
        window.open(data.url, '_blank', 'noopener');
        toast(data.existing ? 'Un appel était déjà en cours : vous le rejoignez' : 'Appel lancé : les membres du groupe sont prévenus');
      } catch (error) { toast(error.message, 'error'); }
    }

    async function toggleMute() {
      const c = state.current;
      try {
        await api(`/channels/${encodeURIComponent(c.id)}/mute`, json('POST', { muted: !c.muted }));
        c.muted = !c.muted;
        renderHead();
        toast(c.muted ? 'Notifications coupées (les @mentions vous sont toujours signalées)' : 'Notifications réactivées');
      } catch (error) { toast(error.message, 'error'); }
    }

    // ===== Chat en direct =====
    // Chaque requête attend jusqu'à WAIT_S secondes l'arrivée d'un message, puis la suivante repart aussitôt.
    // Onglet masqué : on ralentit. Erreur réseau : nouvel essai avec délai croissant.

    function startLive() {
      state.live += 1;
      if (state.abort) state.abort.abort();
      liveLoop(state.live);
    }

    async function liveLoop(token) {
      let failures = 0;
      while (token === state.live) {
        const c = state.current;
        // Rien à suivre (aucun salon lisible ouvert) : openChannel relancera la boucle quand il le faudra
        if (!c || !c.canRead || state.cursor == null) return;
        if (document.hidden) { await sleep(4000); continue; }
        const id = c.id;
        const ctl = new AbortController();
        state.abort = ctl;
        try {
          const { data } = await api(`/channels/${encodeURIComponent(id)}/messages?after=${encodeURIComponent(state.cursor)}&wait=${WAIT_S}`, { signal: ctl.signal });
          if (token !== state.live || state.current?.id !== id) return;
          failures = 0;
          state.liveOk = true;
          state.cursor = data.serverTime;
          const callChanged = JSON.stringify(state.call || null) !== JSON.stringify(data.call || null);
          state.call = data.call;
          if (callChanged) { renderCall(); renderHead(); }
          if (data.messages.length) mergeMessages(data.messages);
        } catch (error) {
          if (ctl.signal.aborted || token !== state.live) return;
          state.liveOk = false;
          // Accès retiré pendant la discussion : la liste se met à jour et le groupe se referme
          if (error.status === 403 || error.status === 404) { await refreshChannels(); return; }
          failures += 1;
          await sleep(Math.min(1000 * 2 ** failures, 15000));
        }
      }
    }

    function mergeMessages(incoming) {
      let fresh = 0;
      incoming.forEach((m) => {
        const i = state.messages.findIndex((x) => x.id === m.id);
        if (i >= 0) state.messages[i] = m; else { state.messages.push(m); if (!m.mine) fresh += 1; }
      });
      // Un message en cours d'envoi reste en bas ; les autres suivent l'heure du serveur
      state.messages.sort((a, b) => (a.pending ? 1 : 0) - (b.pending ? 1 : 0) || new Date(a.createdAt) - new Date(b.createdAt));
      const wasStuck = state.stick;
      renderMessages();
      if (wasStuck) { scrollDown(); markRead(); } else if (fresh) root.querySelector('#slJump').hidden = false;
    }

    let readTimer = null;
    function markRead() {
      clearTimeout(readTimer);
      readTimer = setTimeout(async () => {
        if (!state.current || document.hidden || !state.current.canRead) return;
        try { await api(`/channels/${encodeURIComponent(state.current.id)}/read`, json('POST')); state.current.unread = 0; renderChannels(); } catch (_) { /* sans importance */ }
      }, 600);
    }

    function scrollDown(smooth) {
      const el = root.querySelector('#slScroll');
      if (!el) return;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
      state.stick = true;
      const jump = root.querySelector('#slJump');
      if (jump) jump.hidden = true;
    }

    // ===== Messages =====

    // Texte du message : liens cliquables, @mentions en relief (celles qui me concernent plus marquées)
    function textHtml(m) {
      let html = linkify(m.body);
      (m.mentions || []).forEach((p) => {
        const name = esc(`@${p.name}`);
        html = html.split(name).join(`<span class="sl-mention${p.id === state.me.id ? ' is-me' : ''}">${name}</span>`);
      });
      return html;
    }

    const sizeLabel = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
    function attachmentsHtml(m) {
      if (!m.attachments?.length) return '';
      return `<div class="sl-files">${m.attachments.map((a) => (a.mimeType.startsWith('image/')
        ? `<a class="sl-img" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(a.url)}" alt="${esc(a.name)}" loading="lazy"></a>`
        : `<a class="sl-file" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer"><span>📄</span><span><strong>${esc(a.name)}</strong><small>${sizeLabel(a.size || 0)}</small></span></a>`)).join('')}</div>`;
    }

    function messageHtml(m, grouped) {
      const date = new Date(m.createdAt);
      if (m.deleted) return `<div class="sl-msg sl-msg-deleted${grouped ? ' is-grouped' : ''}" data-id="${esc(m.id)}"><span class="sl-avatar sl-avatar-ghost"></span><div class="sl-bubble"><em>Message supprimé</em></div></div>`;
      const reply = m.replyTo ? `<button type="button" class="sl-quote" data-goto="${esc(m.replyTo.id)}"><strong>${esc(m.replyTo.authorName)}</strong> ${esc(m.replyTo.excerpt)}</button>` : '';
      const badges = `${m.author.isStaff ? '<span class="sl-staff">Bureau</span>' : ''}${m.author.isGroupAdmin ? '<span class="sl-groupadmin">Admin</span>' : ''}`;
      const head = grouped ? '' : `<div class="sl-meta"><strong>${esc(m.author.name)}</strong>${badges}<time datetime="${esc(m.createdAt)}">${hhmm(date)}</time></div>`;
      const avatar = grouped ? '<span class="sl-avatar sl-avatar-ghost"></span>' : (m.author.avatarUrl
        ? `<img class="sl-avatar" src="${esc(m.author.avatarUrl)}" alt="" loading="lazy">`
        : `<span class="sl-avatar" style="--h:${hue(m.author.name)}">${esc(initials(m.author.name))}</span>`);
      const actions = m.pending ? '' : [
        state.current.canPost ? '<button type="button" data-act="reply" title="Répondre">↩</button>' : '',
        m.canEdit ? '<button type="button" data-act="edit" title="Modifier">✎</button>' : '',
        m.canDelete ? '<button type="button" data-act="delete" title="Supprimer">🗑</button>' : '',
      ].join('');
      const status = m.failed ? '<button type="button" class="sl-retry" data-retry="1">⚠ Non envoyé · Renvoyer</button>' : '';
      return `<div class="sl-msg${m.mine ? ' is-mine' : ''}${grouped ? ' is-grouped' : ''}${m.pending ? ' is-pending' : ''}${m.failed ? ' is-failed' : ''}" data-id="${esc(m.id)}">${avatar}
        <div class="sl-bubble">${head}${reply}${m.body ? `<div class="sl-text">${textHtml(m)}${m.editedAt ? ' <span class="sl-edited">(modifié)</span>' : ''}</div>` : ''}${attachmentsHtml(m)}
        ${m.synced ? '<div class="sl-synced">🔗 Aussi publiée dans les Actualités</div>' : ''}${status}
        ${actions ? `<div class="sl-actions">${actions}</div>` : ''}</div></div>`;
    }

    function renderMessages() {
      const el = root.querySelector('#slScroll');
      if (!el || !state.current?.canRead) return;
      if (!state.messages.length) {
        el.innerHTML = `<div class="sl-empty"><div>${esc(state.current.icon)}</div><strong>Aucun message pour l'instant</strong><p>${state.current.canPost ? 'Lancez la conversation, présentez-vous, posez une question.' : 'Les informations du club seront publiées ici.'}</p></div>`;
        return;
      }
      let html = state.hasMore ? '<button type="button" class="sl-older" id="slOlder">Voir les messages précédents</button>' : '';
      let prev = null;
      state.messages.forEach((m) => {
        const date = new Date(m.createdAt);
        if (!prev || dayKey(new Date(prev.createdAt)) !== dayKey(date)) html += `<div class="sl-day"><span>${esc(dayLabel(date))}</span></div>`;
        const grouped = prev && !prev.deleted && !m.deleted && prev.author.id === m.author.id && !m.replyTo && dayKey(new Date(prev.createdAt)) === dayKey(date) && date - new Date(prev.createdAt) < 5 * 60000;
        html += messageHtml(m, grouped);
        prev = m;
      });
      const top = el.scrollHeight - el.scrollTop;
      el.innerHTML = html;
      if (!state.stick) el.scrollTop = el.scrollHeight - top;
      el.querySelector('#slOlder')?.addEventListener('click', loadOlder);
      el.querySelectorAll('.sl-msg').forEach((row) => {
        const id = row.dataset.id;
        row.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b.dataset.act, id)));
        row.querySelector('[data-retry]')?.addEventListener('click', () => retrySend(id));
      });
      el.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => {
        const target = el.querySelector(`.sl-msg[data-id="${CSS.escape(b.dataset.goto)}"]`);
        if (target) { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); target.classList.add('is-flash'); setTimeout(() => target.classList.remove('is-flash'), 1600); }
      }));
    }

    async function loadOlder() {
      const first = state.messages.find((m) => !m.pending);
      if (!first) return;
      state.stick = false;
      try {
        const { data } = await api(`/channels/${encodeURIComponent(state.current.id)}/messages?before=${encodeURIComponent(first.createdAt)}`);
        state.messages = [...data.messages, ...state.messages];
        state.hasMore = data.hasMore;
        renderMessages();
      } catch (error) { toast(error.message, 'error'); }
    }

    async function act(action, id) {
      const message = state.messages.find((m) => m.id === id);
      if (!message) return;
      if (action === 'reply') {
        state.replyTo = message;
        renderComposer();
        root.querySelector('#slInput')?.focus({ preventScroll: true });
      } else if (action === 'edit') {
        const text = prompt('Modifier votre message :', message.body);
        if (text === null || !text.trim() || text.trim() === message.body) return;
        try { const { data } = await api(`/messages/${encodeURIComponent(id)}`, json('PATCH', { body: text })); mergeMessages([data]); } catch (error) { toast(error.message, 'error'); }
      } else if (action === 'delete') {
        if (!confirm(message.mine ? 'Supprimer votre message ?' : `Retirer ce message de ${message.author.name} ?`)) return;
        try { await api(`/messages/${encodeURIComponent(id)}`, { method: 'DELETE' }); mergeMessages([{ ...message, deleted: true, body: '', canEdit: false, canDelete: false }]); } catch (error) { toast(error.message, 'error'); }
      }
    }

    // ===== Saisie =====

    function renderComposer() {
      const box = root.querySelector('#slComposer');
      const c = state.current;
      if (!box || !c) return;
      if (!c.canRead) { box.innerHTML = ''; return; }
      if (!c.canPost) {
        let text = '🔔 Ce salon est réservé aux annonces du bureau. Vous pouvez le lire, pas y écrire.';
        if (!c.staffOnlyPost) text = state.isAdherent ? 'Vous ne pouvez pas écrire ici.' : '🔒 Compte gratuit : vous lisez ce salon. <a href="profile.html#accueil">Devenir adhérent</a> pour y participer.';
        else if (!state.isAdherent) text = '🔔 Ce salon publie les annonces officielles du bureau. Vous pouvez les lire ; pour échanger, <a href="forum.html">le forum</a> et les groupes vous sont ouverts.';
        box.innerHTML = `<p class="sl-readonly">${text}</p>`;
        return;
      }
      const draft = box.querySelector('#slInput')?.value || '';
      const news = state.isOverseer && c.slug === 'annonces';
      box.innerHTML = `${state.replyTo ? `<div class="sl-replying"><span>↩ Réponse à <strong>${esc(state.replyTo.author.name)}</strong> : ${esc((state.replyTo.body || 'Fichier').slice(0, 90))}</span><button type="button" id="slCancelReply" aria-label="Annuler la réponse">&times;</button></div>` : ''}
        <div class="sl-pending" id="slPending"></div>
        <div class="sl-mention-box" id="slMentionBox" hidden role="listbox" aria-label="Mentionner une personne"></div>
        ${news ? '<label class="sl-news-opt"><input type="checkbox" id="slNews"> Publier aussi dans les Actualités (la première ligne devient le titre)</label>' : ''}
        <form class="sl-form" id="slForm">
          <label class="sl-sr" for="slInput">Votre message</label>
          <button type="button" class="sl-attach" id="slAttach" title="Joindre une image ou un PDF (4 Mo max, les photos sont réduites automatiquement)" aria-label="Joindre un fichier">📎</button>
          <input type="file" id="slFile" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" multiple hidden>
          <textarea id="slInput" rows="1" maxlength="2000" placeholder="Écrivez un message pour ${esc(c.name)}…" autocomplete="off"></textarea>
          <button type="submit" class="sl-send" id="slSend" aria-label="Envoyer">Envoyer</button>
        </form>
        <p class="sl-tip">Entrée pour envoyer · Maj + Entrée pour aller à la ligne · @ pour mentionner quelqu'un. Restez respectueux : les admins peuvent retirer un message.</p>`;
      const input = box.querySelector('#slInput');
      input.value = draft;
      const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; };
      input.addEventListener('input', () => { grow(); suggestMentions(); });
      input.addEventListener('keydown', (e) => {
        const open = !box.querySelector('#slMentionBox').hidden;
        if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); moveMention(e.key === 'ArrowDown' ? 1 : -1); return; }
        if (open && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); pickMention(); return; }
        if (open && e.key === 'Escape') { box.querySelector('#slMentionBox').hidden = true; return; }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); box.querySelector('#slForm').requestSubmit(); }
      });
      box.querySelector('#slCancelReply')?.addEventListener('click', () => { state.replyTo = null; renderComposer(); });
      box.querySelector('#slForm').addEventListener('submit', send);
      box.querySelector('#slAttach').addEventListener('click', () => box.querySelector('#slFile').click());
      box.querySelector('#slFile').addEventListener('change', (e) => { uploadFiles([...e.target.files]); e.target.value = ''; });
      renderPending();
      grow();
    }

    // ----- Fichiers joints -----
    // Le site n'accepte pas plus de ~4 Mo par envoi : les photos sont réduites avant l'envoi (qualité d'écran, pas d'impression)
    const MAX_BYTES = 4 * 1024 * 1024;
    const EXT_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };
    const typeOf = (file) => file.type || EXT_TYPES[(file.name.split('.').pop() || '').toLowerCase()] || '';

    function renderPending() {
      const el = root.querySelector('#slPending');
      if (!el) return;
      el.innerHTML = state.files.map((f, i) => `<span class="sl-chip">${f.mimeType.startsWith('image/') ? '🖼️' : '📄'} ${esc(f.name)} <button type="button" data-rm="${i}" aria-label="Retirer ${esc(f.name)}">&times;</button></span>`).join('')
        + (state.uploading ? '<span class="sl-chip sl-chip-wait">Envoi du fichier…</span>' : '');
      el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { state.files.splice(Number(b.dataset.rm), 1); renderPending(); }));
    }

    function shrinkImage(file) {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Image illisible'))), 'image/jpeg', 0.82);
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`« ${file.name} » : format d'image non pris en charge (envoyez plutôt un JPEG ou un PNG)`)); };
        img.src = url;
      });
    }

    async function prepare(file) {
      const type = typeOf(file);
      if (!Object.values(EXT_TYPES).includes(type)) throw new Error(`« ${file.name} » : seuls les images (JPEG, PNG, WebP, GIF) et les PDF sont acceptés`);
      if (type === 'application/pdf') {
        if (file.size > MAX_BYTES) throw new Error(`« ${file.name} » pèse ${(file.size / 1048576).toFixed(1)} Mo : les PDF sont limités à 4 Mo`);
        return { blob: file, name: file.name, type };
      }
      // Les GIF animés restent tels quels s'ils sont assez légers ; le reste est réduit et recompressé
      if (type === 'image/gif' && file.size <= MAX_BYTES) return { blob: file, name: file.name, type };
      if (type !== 'image/gif' && file.size <= 600 * 1024) return { blob: file, name: file.name, type };
      const blob = await shrinkImage(file);
      if (blob.size > MAX_BYTES) throw new Error(`« ${file.name} » est trop lourd même après réduction`);
      return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg' };
    }

    async function uploadFiles(files) {
      for (const file of files) {
        if (state.files.length + state.uploading >= 4) { toast('4 fichiers maximum par message', 'error'); break; }
        state.uploading += 1;
        renderPending();
        try {
          const ready = await prepare(file);
          const form = new FormData();
          form.append('file', new File([ready.blob], ready.name, { type: ready.type }));
          const { data } = await api('/upload', { method: 'POST', body: form });
          state.files.push(data);
        } catch (error) {
          toast(error.message || 'Fichier non envoyé : vérifiez votre connexion et réessayez', 'error');
        }
        state.uploading -= 1;
        renderPending();
      }
    }

    // ----- Mentions (@) -----
    let mentionIndex = 0;
    let mentionMatches = [];
    const MENTION_RE = /(?:^|\s)@([^\s@]{0,30}(?: [^\s@]{0,30})?)$/;
    const plain = (v) => String(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    let peopleRetry = 0;

    function suggestMentions() {
      const input = root.querySelector('#slInput');
      const box = root.querySelector('#slMentionBox');
      if (!input || !box) return;
      const before = input.value.slice(0, input.selectionStart);
      const match = before.match(MENTION_RE);
      if (!match) { box.hidden = true; return; }
      // La liste n'a pas pu se charger (réseau lent) : nouvel essai à la volée
      if (!state.people.length && peopleRetry < 3 && state.current) {
        const id = state.current.id;
        peopleRetry += 1;
        api(`/channels/${encodeURIComponent(id)}/people`).then((r) => { if (state.current?.id === id) { state.people = r.data; suggestMentions(); } }).catch(() => {});
      }
      const terms = plain(match[1]).split(' ').filter(Boolean);
      mentionMatches = state.people.filter((p) => { const n = plain(p.name); return terms.every((t) => n.includes(t)); });
      if (!mentionMatches.length) { box.hidden = true; return; }
      mentionIndex = 0;
      box.hidden = false;
      box.innerHTML = mentionMatches.map((p, i) => `<button type="button" role="option" class="sl-mention-item${i === 0 ? ' is-on' : ''}" data-i="${i}"><span class="sl-avatar" style="--h:${hue(p.name)}">${esc(initials(p.name))}</span>${esc(p.name)}</button>`).join('')
        + `<div class="sl-mention-count">${mentionMatches.length} personne${mentionMatches.length > 1 ? 's' : ''}</div>`;
      box.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); mentionIndex = Number(b.dataset.i); pickMention(); }));
    }
    function moveMention(step) {
      mentionIndex = (mentionIndex + step + mentionMatches.length) % mentionMatches.length;
      root.querySelectorAll('.sl-mention-item').forEach((el, i) => {
        el.classList.toggle('is-on', i === mentionIndex);
        if (i === mentionIndex) el.scrollIntoView({ block: 'nearest' });
      });
    }
    function pickMention() {
      const person = mentionMatches[mentionIndex];
      const input = root.querySelector('#slInput');
      if (!person || !input) return;
      const pos = input.selectionStart;
      const before = input.value.slice(0, pos).replace(/@[^\s@]{0,30}(?: [^\s@]{0,30})?$/, `@${person.name} `);
      input.value = before + input.value.slice(pos);
      input.setSelectionRange(before.length, before.length);
      state.mentionMap.set(person.name, person.id);
      root.querySelector('#slMentionBox').hidden = true;
      input.focus({ preventScroll: true });
    }

    // ----- Envoi : le message s'affiche tout de suite, la confirmation du serveur le remplace -----

    function send(event) {
      event.preventDefault();
      if (state.uploading) { toast('Patientez : un fichier est en cours d\'envoi', 'error'); return; }
      const input = root.querySelector('#slInput');
      const body = input.value.trim();
      if (!body && !state.files.length) return;
      // Seules les personnes dont le @nom est encore dans le texte sont mentionnées
      const mentionIds = [...state.mentionMap].filter(([name]) => body.includes(`@${name}`)).map(([, id]) => id);
      const payload = { body, replyToId: state.replyTo?.id || null, mentionIds, attachments: state.files };
      if (root.querySelector('#slNews')?.checked) payload.publishToNews = true;
      const temp = {
        id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, channelId: state.current.id, body, attachments: state.files.slice(), mentions: [],
        deleted: false, createdAt: new Date().toISOString(), editedAt: null, mine: true, pending: true, canEdit: false, canDelete: false,
        author: { id: state.me.id, name: state.me.name, avatarUrl: null, isStaff: state.isStaff, isGroupAdmin: false },
        replyTo: state.replyTo ? { id: state.replyTo.id, authorName: state.replyTo.author.name, excerpt: (state.replyTo.body || 'Fichier').slice(0, 120) } : null,
        _payload: payload, _channel: state.current.id,
      };
      state.replyTo = null;
      state.files = [];
      state.mentionMap = new Map();
      state.stick = true;
      input.value = '';
      state.messages.push(temp);
      renderMessages();
      scrollDown();
      renderComposer();
      root.querySelector('#slInput')?.focus({ preventScroll: true });
      transmit(temp);
    }

    async function transmit(temp) {
      temp.failed = false; temp.pending = true;
      state.sending += 1;
      try {
        const { data } = await api(`/channels/${encodeURIComponent(temp._channel)}/messages`, json('POST', temp._payload));
        if (state.current?.id === temp._channel) {
          state.messages = state.messages.filter((m) => m.id !== temp.id);
          // Le message a pu arriver avant la réponse (chat en direct) : jamais en double
          mergeMessages([data]);
        }
      } catch (error) {
        temp.pending = false; temp.failed = true;
        if (state.current?.id === temp._channel) renderMessages();
        toast(error.message || 'Message non envoyé', 'error');
      } finally { state.sending -= 1; }
    }

    function retrySend(id) {
      const temp = state.messages.find((m) => m.id === id && m.failed);
      if (!temp) return;
      renderMessages();
      transmit(temp).then(() => renderMessages());
    }

    window.addEventListener('beforeunload', () => { if (state.abort) state.abort.abort(); });

    // Ce que la fenêtre d'administration utilise : rien d'autre n'est exposé
    window.SalonAdmin?.attach({
      api, json, esc, toast, hue, initials, state,
      reload: async (openId) => {
        await loadChannels(); renderChannels();
        if (openId) await openChannel(openId);
        else if (!state.current) { setView('list'); renderMain(); } else { renderHead(); if (!state.current.canRead) renderMain(); }
      },
    });
    start();
  }

  window.Salon = { mount };
})();
