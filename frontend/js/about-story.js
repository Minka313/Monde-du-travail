/**
 * À propos : la trajectoire du club en mouvement.
 * - frise des 5 phases pilotée par le défilement (carte de progression collante + courbe),
 * - apparition douce des blocs, prochain samedi calculé, « Choisissez votre place », citations.
 * Aucun chiffre n'est inventé : les compteurs viennent de /api/public-stats (voir main.js) et la courbe est qualitative.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Réglages publics (une seule requête partagée par la frise et les citations)
  let settingsPromise = null;
  const getSettings = () => {
    if (!settingsPromise) settingsPromise = (window.Api && window.Api.settings ? window.Api.settings.getPublic() : Promise.reject(new Error('API absente'))).then((r) => (r && r.data) || {}).catch(() => ({}));
    return settingsPromise;
  };

  // ---------- Apparition au défilement ----------
  function initReveal() {
    const items = document.querySelectorAll('.as-reveal');
    if (!('IntersectionObserver' in window) || reduceMotion) { items.forEach((el) => el.classList.add('is-in')); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    items.forEach((el) => io.observe(el));
  }

  // ---------- Frise : carte de progression + courbe ----------
  function buildTrail() {
    const list = $('asSteps');
    const chartBox = $('asChart');
    if (!list || !chartBox) return;
    const steps = Array.from(list.querySelectorAll('.as-step'));
    const N = steps.length;
    // Dernière étape déjà atteinte (les étapes datées dans le futur restent « à venir »)
    let current = 0;
    steps.forEach((s, i) => { if (s.dataset.s !== 'next') current = i; });

    // Courbe qualitative : elle monte avec les phases, sans valeur chiffrée
    const W = 460; const H = 250; const padL = 24; const padR = 24; const top = 28; const bottom = 40;
    const xs = steps.map((_, i) => padL + (i * (W - padL - padR)) / (N - 1));
    const ys = steps.map((_, i) => H - bottom - ((i + 0.4) / (N - 0.2)) * (H - bottom - top));
    const pt = (i) => `${xs[i].toFixed(1)},${ys[i].toFixed(1)}`;
    const done = xs.slice(0, current + 1).map((_, i) => pt(i)).join(' ');
    const next = xs.slice(current).map((_, i) => pt(i + current)).join(' ');
    const area = `${xs[0].toFixed(1)},${H - bottom} ${done} ${xs[current].toFixed(1)},${H - bottom}`;
    const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${(top + (H - bottom - top) * (1 - f)).toFixed(1)}" y2="${(top + (H - bottom - top) * (1 - f)).toFixed(1)}"/>`).join('');
    chartBox.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe de progression du club, étape par étape">
        <defs><linearGradient id="asArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a4568" stop-opacity=".28"/><stop offset="1" stop-color="#1a4568" stop-opacity="0"/></linearGradient></defs>
        ${grid}
        <polygon class="area" points="${area}"/>
        <polyline class="line-done" points="${done}"/>
        ${current < N - 1 ? `<polyline class="line-next" points="${next}"/>` : ''}
        <circle class="halo" id="asHalo" r="18" cx="${xs[0]}" cy="${ys[0]}"/>
        ${steps.map((s, i) => `<circle class="dot ${i <= current ? 'done' : ''}" data-i="${i}" r="6" cx="${xs[i].toFixed(1)}" cy="${ys[i].toFixed(1)}"/>`).join('')}
        ${steps.map((s, i) => `<text class="axis-label" data-i="${i}" x="${xs[i].toFixed(1)}" y="${H - 12}">${esc(s.dataset.label || '')}</text>`).join('')}
      </svg>
      <div class="as-tip" id="asTip"><b></b><span></span></div>`;

    const halo = $('asHalo');
    const tip = $('asTip');
    const dots = chartBox.querySelectorAll('.dot');
    const labels = chartBox.querySelectorAll('.axis-label');
    const STATUS = { done: 'Fait', current: 'En cours', next: 'À venir' };
    let active = -1;

    function setActive(i) {
      if (i === active || i < 0) return;
      active = i;
      const s = steps[i];
      steps.forEach((el, k) => { el.classList.toggle('is-active', k === i); if (k === i) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current'); });
      $('asNum').textContent = String(i + 1);
      $('asMeterTitle').textContent = s.dataset.title || '';
      $('asMeterOut').textContent = s.dataset.out || '';
      $('asFoot').textContent = `Étape ${i + 1}/${N}`;
      $('asTotal').textContent = `/ ${N}`;
      const st = $('asStatus'); st.dataset.s = s.dataset.s; st.textContent = STATUS[s.dataset.s] || '';
      dots.forEach((d, k) => d.classList.toggle('on', k === i));
      labels.forEach((l, k) => l.classList.toggle('on', k === i));
      halo.setAttribute('cx', xs[i].toFixed(1)); halo.setAttribute('cy', ys[i].toFixed(1));
      // Infobulle positionnée en pourcentage de la zone du graphique
      tip.style.left = `${Math.min(76, Math.max(24, (xs[i] / W) * 100))}%`;
      tip.style.top = `${(ys[i] / H) * 100}%`;
      tip.querySelector('b').textContent = `Étape ${i + 1} · ${s.dataset.title || ''}`;
      tip.querySelector('span').textContent = STATUS[s.dataset.s] || '';
    }
    setActive(0);

    if ('IntersectionObserver' in window) {
      // La phase active est celle qui croise le milieu de l'écran
      const io = new IntersectionObserver((entries) => {
        entries.forEach((e) => { if (e.isIntersecting) setActive(steps.indexOf(e.target)); });
      }, { rootMargin: '-42% 0px -48% 0px', threshold: 0 });
      steps.forEach((s) => io.observe(s));
    }
    // Clic sur un point de la courbe : on glisse vers la phase
    dots.forEach((d) => d.addEventListener('click', () => steps[Number(d.dataset.i)].scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })));
  }


  // ---------- Grandes étapes : le contenu vient de l'admin (Vitrine & Éditorial › À propos) ----------
  const shortOut = (t) => { const m = String(t || '').match(/^(.{40,130}?[.!?])(\s|$)/); return m ? m[1] : String(t || '').slice(0, 120); };
  const yearOf = (y) => { const m = String(y || '').match(/\d{4}/); return m ? Number(m[0]) : null; };
  function statusOf(i, n, list) {
    const now = new Date().getFullYear();
    const y = yearOf(list[i].year);
    if (y && y > now) return 'next';
    return i === n - 1 ? 'current' : 'done';
  }
  const LIVE = `<div class="as-live" aria-label="Le club aujourd'hui">
      <div><strong data-stat-key="community">–</strong><small>membres de la communauté</small></div>
      <div><strong data-stat-key="mentors">–</strong><small>mentors et experts partenaires</small></div>
      <div><strong data-stat-key="totalTraining">–</strong><small>formations et ateliers</small></div>
      <div><strong data-stat-key="totalOrientationGuides">–</strong><small>fiches métiers et guides</small></div>
    </div><p class="as-live-note">Chiffres réels, mis à jour en direct.</p>`;
  function stepsHtml(list) {
    const n = list.length;
    return list.map((st, i) => {
      const status = statusOf(i, n, list);
      const pill = status === 'done' ? 'Fait' : status === 'current' ? 'En cours' : 'À venir';
      return `<li class="as-step is-in" data-s="${status}" data-title="${esc(st.title)}" data-label="${i + 1}" data-out="${esc(shortOut(st.description))}">
        <span class="as-step-num" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
        <article class="as-card" data-n="${i + 1}">
          <div class="as-card-head"><span class="as-year">${esc(st.year || '')}</span><span class="as-pill">Étape ${i + 1} · ${pill}</span></div>
          <h3>${esc(st.title)}</h3>
          <p>${esc(st.description || '')}</p>
          ${status === 'current' ? LIVE : ''}
        </article></li>`;
    }).join('');
  }
  async function fillLiveStats() {
    const tiles = document.querySelectorAll('.as-live [data-stat-key]');
    if (!tiles.length) return;
    try {
      const base = (window.AppConfig && window.AppConfig.API_BASE) || '/api';
      const res = await fetch(`${base}/public-stats`);
      const json = await res.json();
      const stats = json && json.success ? json.data : null;
      if (!stats) return;
      tiles.forEach((el) => { const v = stats[el.dataset.statKey]; if (v != null) el.textContent = Number(v).toLocaleString('fr-FR'); });
    } catch (_) { /* on garde les valeurs affichées */ }
  }
  async function initTrail() {
    const list = $('asSteps');
    if (!list) return;
    try {
      const admin = (await getSettings())['about.timeline_steps'];
      if (Array.isArray(admin) && admin.length >= 2 && admin.every((s) => s && s.title)) {
        list.innerHTML = stepsHtml(admin.slice(0, 12));
      }
    } catch (_) { /* repli : les étapes déjà présentes dans la page */ }
    buildTrail();
    fillLiveStats();
  }

  // ---------- Ce que nous construisons : domaines et projet phare (admin : Vitrine & Éditorial) ----------
  const safeLink = (v) => (/^[a-z0-9-]+\.html(\?[^#\s]*)?$/i.test(v || '') || /^https:\/\//i.test(v || '') ? v : '');
  async function initBuild() {
    const grid = $('asDomains');
    if (!grid) return;
    const cfg = await getSettings();
    const actions = cfg['about.actions'];
    if (Array.isArray(actions) && actions.length) {
      const agri = $('asAgriCard');
      grid.querySelectorAll('.as-domain:not(.as-mission)').forEach((el) => el.remove());
      const html = actions.map((a, k) => {
        const link = safeLink(a.link);
        const inner = `<span class="ico" aria-hidden="true">${esc(a.icon || '•')}</span><span class="no" aria-hidden="true">${String(k + 1).padStart(2, '0')}</span><h3>${esc(a.title)}</h3><p>${esc(a.text)}</p>${link ? `<span class="go">${esc(a.cta || 'En savoir plus →')}</span>` : ''}`;
        return link ? `<a class="as-domain is-in" href="${esc(link)}">${inner}</a>` : `<div class="as-domain is-in">${inner}</div>`;
      }).join('');
      if (agri) agri.insertAdjacentHTML('beforebegin', html); else grid.insertAdjacentHTML('beforeend', html);
    }
    const f = cfg['about.flagship'];
    const card = $('asAgriCard');
    if (card && f && typeof f === 'object' && !Array.isArray(f)) {
      if (!f.title) { card.style.display = 'none'; return; }
      $('asAgri').textContent = f.title;
      $('asAgriTag').textContent = f.tag || '';
      $('asAgriText').textContent = f.text || '';
      const note = $('asAgriNote'); note.textContent = f.note || ''; note.style.display = f.note ? '' : 'none';
      const steps = Array.isArray(f.steps) ? f.steps : [];
      const list = $('asAgriSteps');
      list.innerHTML = steps.map((t, i) => `<li><b>${i + 1}</b>${esc(t)}</li>`).join('');
      list.hidden = !steps.length;
    }
  }

  // ---------- Le rythme du club : réunion régulière (admin : Vitrine & Éditorial) ----------
  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  async function initRhythm() {
    const box = $('asNextSat');
    if (!box) return;
    const r = (await getSettings())['about.rhythm'];
    let weekday = 6; let hour = '21 h';
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      const sessions = Array.isArray(r.sessions) ? r.sessions : [];
      const section = $('asRhythm') && $('asRhythm').closest('section');
      if (!r.title && !sessions.length) { if (section) section.style.display = 'none'; return; }
      if (r.title) $('asRhythm').textContent = r.title;
      if (r.intro != null) $('asRhythmIntro').textContent = r.intro;
      if (Number.isInteger(r.weekday)) weekday = r.weekday;
      if (r.hour) hour = r.hour;
      $('asSessions').innerHTML = sessions.map((x) => `<div class="as-session">${x.time ? `<span class="time">${esc(x.time)}</span>` : ''}<h3>${esc(x.title)}</h3>${(x.items || []).length ? `<ul>${x.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}</div>`).join('');
      $('asSessions').dataset.n = String(sessions.length);
    }
    // Prochaine date : le jour choisi dans l'admin
    const now = new Date();
    const d = new Date(now);
    const add = (weekday - now.getDay() + 7) % 7;
    d.setDate(now.getDate() + add);
    const label = add === 0 ? "aujourd'hui" : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    box.textContent = label;
    const h = $('asNextHour'); if (h) h.textContent = hour;
    if (!DAYS[weekday]) { const nb = $('asNextBox'); if (nb) nb.style.display = 'none'; }
  }

  // ---------- Choisissez votre place ----------
  const MAIL = 'lemondedutravailsen@gmail.com';
  const PLACES = [
    { key: 'comm', label: '🎬 Communication', title: 'Communication', text: 'Faire connaître le club, présenter ses projets et montrer ses résultats : un travail régulier, pas seulement des affiches.', roles: ['Rédaction : articles, messages, scripts de vidéos', 'Graphisme : affiches, infographies, miniatures', 'Audiovisuel : tournages, interviews, montage', 'Réseaux sociaux : publier, animer, suivre les statistiques', 'Relations publiques : partenaires et médias', 'Stratégie éditoriale : thèmes et calendrier'] },
    { key: 'agri', label: '🌱 Agrinova', title: 'Agrinova', text: 'Le projet agricole du club a besoin de plusieurs responsables pour démarrer à l\'échelle locale.', roles: ['Coordination du projet', 'Suivi technique agricole', 'Recherche et nouvelles idées', 'Logistique : matériel et équipements', 'Suivi financier et budgets', 'Partenariats avec agriculteurs, entreprises et institutions'] },
    { key: 'sens', label: '📣 Sensibilisation', title: 'Sensibilisation', text: 'Informer la population avec des contenus utiles, compréhensibles et fiables : travail et emploi, éducation, entrepreneuriat, numérique, société.', roles: ['Choisir les thèmes et faire des recherches', 'Vérifier les informations', 'Préparer les messages et les campagnes', 'Proposer un calendrier de publication', 'Travailler avec la Communication'] },
    { key: 'site', label: '💻 Site internet', title: 'Site internet', text: 'Le site est un projet permanent : il demande une équipe organisée pour le faire vivre.', roles: ['Responsable des contenus : recevoir, vérifier, organiser', 'Responsable technique : fonctionnement et sécurité', 'Administration numérique : inscriptions, accès, aide aux utilisateurs', 'Proposer des améliorations'] },
    { key: 'form', label: '🎓 Formation', title: 'Formation et pédagogie', text: 'Concevoir des programmes d\'ateliers et accompagner les apprenants.', roles: ['Concevoir les programmes d\'ateliers', 'Coordonner les formateurs et les mentors', 'Suivre le parcours des apprenants'], link: ['Voir les formations', 'formations.html'] },
    { key: 'ment', label: '🤝 Mentorat', title: 'Mentorat', text: 'Permettre aux débutants d\'apprendre auprès de personnes expérimentées. Que vous ayez de l\'expérience à transmettre ou un chemin à construire, il y a une place.', roles: ['Transmettre : accompagner un ou deux jeunes', 'Apprendre : demander un mentor', 'Animer un groupe de mentorat'], link: ['Devenir mentor', 'devenir-mentor.html'] },
    { key: 'part', label: '🏛️ Partenariats', title: 'Partenariats et relations extérieures', text: 'Le club souhaite travailler avec les entreprises, agriculteurs, établissements scolaires, universités, associations, institutions et collectivités.', roles: ['Prospecter des sponsors et partenaires', 'Nouer des relations avec universités et entreprises', 'Organiser des événements et rencontres'] },
  ];

  function initPlace() {
    const tabs = $('asTabs'); const panel = $('asPanel');
    if (!tabs || !panel) return;
    tabs.innerHTML = PLACES.map((p, i) => `<button type="button" class="as-tab" role="tab" id="asTab-${p.key}" data-i="${i}" aria-selected="${i === 0}" aria-controls="asPanel" tabindex="${i === 0 ? 0 : -1}">${esc(p.label)}</button>`).join('');
    function show(i) {
      const p = PLACES[i];
      tabs.querySelectorAll('.as-tab').forEach((b, k) => { b.setAttribute('aria-selected', String(k === i)); b.tabIndex = k === i ? 0 : -1; });
      panel.setAttribute('aria-labelledby', `asTab-${p.key}`);
      const subject = encodeURIComponent(`Je veux contribuer : ${p.title}`);
      const body = encodeURIComponent('Bonjour,\n\nJe souhaite contribuer au club dans le domaine « ' + p.title + ' ».\n\nMon profil / mes disponibilités :\n');
      panel.innerHTML = `<h3>${esc(p.title)}</h3><p>${esc(p.text)}</p><ul>${p.roles.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        <div class="as-panel-actions"><a class="as-btn as-btn-gold" href="mailto:${MAIL}?subject=${subject}&body=${body}">Je veux contribuer →</a>${p.link ? `<a class="as-btn as-btn-outline" href="${p.link[1]}">${esc(p.link[0])}</a>` : ''}</div>`;
    }
    tabs.addEventListener('click', (e) => { const b = e.target.closest('.as-tab'); if (b) show(Number(b.dataset.i)); });
    tabs.addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      const all = Array.from(tabs.querySelectorAll('.as-tab'));
      const i = all.findIndex((b) => b.getAttribute('aria-selected') === 'true');
      const n = (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
      show(n); all[n].focus(); e.preventDefault();
    });
    show(0);
  }

  // ---------- Citations ----------
  async function initQuotes() {
    const stage = $('asQuoteStage');
    if (!stage) return;
    // Les citations se modifient dans l'admin (Vitrine & Éditorial › Citations). Listez vide : la bande est masquée.
    const admin = (await getSettings())['about.quotes'];
    if (Array.isArray(admin)) {
      const valid = admin.filter((q) => q && q.text && q.author);
      if (!valid.length) { const band = stage.closest('.as-quotes'); if (band) band.style.display = 'none'; return; }
      stage.innerHTML = valid.map((q, k) => `<figure class="as-quote${k === 0 ? ' is-on' : ''}"><blockquote>« ${esc(q.text)} »</blockquote><figcaption>${esc(q.author)}${q.origin ? `<small>${esc(q.origin)}</small>` : ''}</figcaption></figure>`).join('');
      const dotsBox = $('asDots');
      if (dotsBox) dotsBox.innerHTML = valid.map((_, k) => `<i${k === 0 ? ' class="on"' : ''}></i>`).join('');
      const ctrl = document.querySelector('.as-quote-ctrl');
      if (ctrl) ctrl.style.display = valid.length > 1 ? '' : 'none';
    }
    const quotes = Array.from(stage.querySelectorAll('.as-quote'));
    const dots = Array.from(document.querySelectorAll('#asDots i'));
    let i = 0; let timer = null;
    function go(n) {
      quotes[i].classList.remove('is-on');
      i = (n + quotes.length) % quotes.length;
      quotes[i].classList.add('is-on');
      dots.forEach((d, k) => d.classList.toggle('on', k === i));
    }
    function auto() { if (reduceMotion || quotes.length < 2) return; clearInterval(timer); timer = setInterval(() => go(i + 1), 8000); }
    $('asQPrev').addEventListener('click', () => { go(i - 1); auto(); });
    $('asQNext').addEventListener('click', () => { go(i + 1); auto(); });
    stage.addEventListener('mouseenter', () => clearInterval(timer));
    stage.addEventListener('mouseleave', auto);
    auto();
  }

  document.addEventListener('DOMContentLoaded', () => { initReveal(); initTrail(); initBuild(); initRhythm(); initPlace(); initQuotes(); });
})();
