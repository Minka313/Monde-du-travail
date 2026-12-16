/**
 * Mon espace (profile.html) : le centre de la plateforme.
 * - barre latérale + panneaux (navigation par #ancre) ;
 * - Accueil guidé : prochaine étape, parcours, besoin du jour, à venir, notifications, pistes pour vous ;
 * - range les anciennes boîtes du profil (qui gardent leur logique) dans les bons panneaux.
 * Rien n'est inventé : chaque carte vient des données réelles du compte (profil, test RIASEC, favoris,
 * mentorat, réunions, notifications, suivi de candidatures).
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const readJson = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (_) { return fallback; } };
  const fmtDay = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtHour = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const track = (name, detail) => { try { window.AnalyticsTracker && window.AnalyticsTracker.track(name, 'mon-espace', detail); } catch (_) { /* mesure indisponible */ } };

  const PANELS = {
    accueil: { title: 'Accueil' },
    parcours: { title: 'Mon parcours', lead: 'Ce que vous savez de vous, ce que vous avez déjà fait, et ce qu\'il vous reste à explorer.' },
    formations: { title: 'Mes formations', lead: 'Vos inscriptions aux formations et ateliers du club.' },
    mentor: { title: 'Mon mentor', lead: 'Un professionnel ou un étudiant avancé qui vous accompagne, avec des objectifs et des étapes clairs.' },
    favoris: { title: 'Mes favoris', lead: 'Les métiers et les ressources que vous avez gardés de côté, et ce que vous en faites.' },
    agenda: { title: 'Agenda', lead: 'Vos prochaines séances de mentorat et réunions, au même endroit.' },
    notifications: { title: 'Notifications', lead: 'Les nouvelles qui vous concernent : réponses, rappels, invitations.' },
    ecoute: { title: 'Parler au club', lead: 'Une question, un doute, un coup de moins bien, une idée : écrivez à la Présidence du club. Votre message est privé et nous vous répondons.' },
    communaute: { title: 'Communauté', lead: 'Posez vos questions, partagez votre expérience et rencontre d\'autres jeunes comme vous.' },
    espaces: { title: 'Mes espaces', lead: 'Les outils liés à votre fonction au sein du club.' },
    compte: { title: 'Mon compte', lead: 'Vos informations, votre situation et votre session.' },
  };

  const TYPES = [
    { value: 'LYCEEN', label: 'Lycéen·ne ou élève', icon: '🎒' },
    { value: 'ETUDIANT', label: 'Étudiant·e', icon: '🎓' },
    { value: 'DIPLOME', label: 'Jeune diplômé·e', icon: '📜' },
    { value: 'EMPLOI', label: 'En recherche d\'emploi', icon: '🔎' },
    { value: 'ENTREPRENEUR', label: 'Entrepreneur·e', icon: '🚀' },
    { value: 'AUTRE', label: 'Autre', icon: '✨' },
  ];

  // Pistes proposées selon la situation (liens vers des pages qui existent)
  const SUGGEST = {
    LYCEEN: [
      ['🧭', 'Choisissez votre filière', 'Comparez les métiers et les parcours pour savoir quoi viser après le bac.', 'job.html'],
      ['🎯', 'Concours et bourses', 'Les concours à préparer, avec dates limites et liens officiels.', 'ressources.html'],
      ['🤝', 'Parlez à un mentor', 'Un regard extérieur pour avancer plus sûr(e) de vous.', 'mentors.html'],
    ],
    ETUDIANT: [
      ['🌍', 'Bourses et programmes', 'Bourses d\'études et programmes ouverts aux étudiants.', 'ressources.html'],
      ['📚', 'Développez vos compétences', 'Les formations et ateliers du club, à votre rythme.', 'formations.html'],
      ['🤝', 'Trouvez un mentor', 'Des aînés qui ont déjà fait le chemin.', 'mentors.html'],
    ],
    DIPLOME: [
      ['📣', 'Appels à candidatures', 'Concours et programmes ouverts, avec les conditions.', 'ressources.html'],
      ['📚', 'Montez en compétences', 'Formations utiles pour entrer sur le marché du travail.', 'formations.html'],
      ['💼', 'Explorez les métiers', 'Fiches détaillées : compétences et débouchés.', 'job.html'],
    ],
    EMPLOI: [
      ['📣', 'Opportunités à saisir', 'Concours, programmes et appels à candidatures.', 'ressources.html'],
      ['📚', 'Développez vos compétences', 'Formations et ateliers pour vous démarquer.', 'formations.html'],
      ['💬', 'Échangez avec la communauté', 'Partagez votre expérience et posez vos questions.', 'forum.html'],
    ],
    ENTREPRENEUR: [
      ['💡', 'Appels pour projets', 'Programmes et appels à surveiller pour faire avancer votre projet.', 'ressources.html'],
      ['📚', 'Formations', 'Ateliers pour structurer et présenter votre projet.', 'formations.html'],
      ['🤝', 'Mentors', 'Quelqu\'un qui connaît le terrain.', 'mentors.html'],
    ],
    DEFAULT: [
      ['🧭', 'Découvrez votre profil', 'Le test RIASEC vous aide à repérer les métiers qui vous correspondent.', 'test-riasec.html'],
      ['💼', 'Explorez les métiers', 'Fiches détaillées : études, compétences, débouchés.', 'job.html'],
      ['🎯', 'Concours et bourses', 'Les opportunités à saisir, avec leurs dates limites.', 'ressources.html'],
    ],
  };

  // « De quoi avez-vous besoin aujourd'hui ? » : chaque réponse mène à une aide réelle
  const NEEDS = [
    { id: 'choisir', label: 'Je ne sais pas quoi choisir', text: 'C\'est très courant, et ça se travaille. Commencez par mieux vous connaître : le test RIASEC vous donne vos centres d\'intérêt dominants et des métiers adaptés, puis vous pourrez comparer des pistes concrètes.', actions: [['Passer le test RIASEC', 'test-riasec.html', true], ['Explorer les métiers', 'job.html']] },
    { id: 'bourse', label: 'Je cherche une bourse ou un concours', text: 'Les fiches de la rubrique Ressources indiquent les conditions, les dates limites et le lien officiel pour candidater. Gardez celles qui vous intéressent en favori pour ne rien manquer.', actions: [['Voir les ressources', 'ressources.html', true]] },
    { id: 'accompagne', label: 'Je veux être accompagné(e)', text: 'Un mentor vous aide à fixer des objectifs, à avancer étape par étape et à garder le cap. Vous pouvez voir les mentors du club et faire votre demande.', actions: [['Demander un mentor', '#mentor', true], ['Voir les mentors', 'mentors.html']] },
    { id: 'question', label: 'J\'ai une question', text: 'Posez-la à la communauté : d\'autres jeunes et des membres du club répondent, et votre question aidera aussi ceux qui se la posent.', actions: [['Poser une question', 'forum-create.html', true], ['Lire les discussions', 'forum.html']] },
    { id: 'former', label: 'Je veux me former', text: 'Le club propose des formations et ateliers pour développer des compétences utiles : prise de parole, CV, entretien, méthode de travail…', actions: [['Voir les formations', 'formations.html', true]] },
    { id: 'perdu', label: 'Je me sens perdu(e)', text: 'Merci de le dire : ce n\'est pas un échec, c\'est le point de départ de beaucoup de parcours. Faites une chose à la fois. Le test RIASEC prend quelques minutes, et un mentor ou la communauté peuvent vous écouter et vous conseiller.', actions: [['Écrire au club', '#ecoute', true], ['Faire le test (5 min)', 'test-riasec.html'], ['Parler à un mentor', '#mentor']] },
    { id: 'ecrire', label: 'Je veux écrire au club', text: 'Une question, une idée, un souci ou simplement besoin de parler : écrivez à la Présidence. Votre message est privé, nous vous répondons ici, dans votre espace.', actions: [['Écrire au club', '#ecoute', true]] },
  ];

  const state = {
    user: null, isVisitor: true, profileType: null, riasec: null, favJobs: [], formations: [], oppFavs: [],
    mentoring: null, meetings: [], outcomes: [], notifs: [], unread: 0, loaded: {}, activity: null, listen: { threads: [], topics: {}, unread: 0 }, openThread: null,
  };
  let currentPanel = 'accueil';

  // ---------- Panneaux et navigation ----------
  function buildPanels() {
    Object.keys(PANELS).forEach((key) => {
      const panel = $('msPanel-' + key);
      if (!panel) return;
      const head = key === 'accueil' ? '' : `<header><h2 class="ms-title" id="msTitle-${key}" tabindex="-1">${esc(PANELS[key].title)}</h2><p class="ms-lead">${esc(PANELS[key].lead)}</p></header>`;
      panel.innerHTML = head + `<div class="ms-slot" data-slot="${key}"></div>`;
    });
  }

  const slot = (key) => document.querySelector(`#msPanel-${key} .ms-slot`);
  function move(id, key) { const el = $(id); const s = slot(key); if (el && s) s.appendChild(el); }

  function show(name, { focus = false, scroll = false } = {}) {
    if (!PANELS[name]) name = 'accueil';
    if (name === 'espaces' && $('msNavEspaces').hidden) name = 'accueil';
    currentPanel = name;
    document.querySelectorAll('.ms-panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    document.querySelectorAll('#msNav a').forEach((a) => {
      if (a.dataset.panel === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (name === 'notifications') markNotifsSeen();
    if (focus) { const h = $('msTitle-' + name) || $('msHelloTitle'); if (h) h.focus({ preventScroll: true }); }
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function route() {
    const name = (location.hash || '#accueil').replace('#', '');
    show(name, { focus: Boolean(location.hash), scroll: Boolean(location.hash) && window.innerWidth <= 960 });
  }

  // Les liens « #mentor » des cartes passent par le même routage
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || !$('msShell') || !$('msShell').contains(a)) return;
    const name = a.getAttribute('href').slice(1);
    if (!PANELS[name]) return;
    e.preventDefault();
    if (location.hash !== '#' + name) history.pushState(null, '', '#' + name);
    route();
  });
  window.addEventListener('hashchange', route);

  // ---------- Accueil ----------
  function buildHome() {
    const p = slot('accueil');
    p.innerHTML = `
      <div class="ms-hello" role="region" aria-label="Bienvenue">
        <span class="ms-hello-kicker" id="msHelloKicker">Mon espace</span>
        <h2 id="msHelloTitle" tabindex="-1">Bonjour</h2>
        <p id="msHelloText">On prépare votre espace…</p>
      </div>
      <div id="msAlerts"></div>
      <div id="msNext"></div>
      <div id="msJoinSlot"></div>
      <div class="ms-card" id="msProgressCard"><div class="ms-card-head"><h3>Votre parcours</h3></div><div id="msProgress"></div></div>
      <div class="ms-grid-2">
        <div class="ms-card" id="msNeeds"></div>
        <div class="ms-card" id="msSoon"></div>
      </div>
      <div class="ms-card" id="msForYou"></div>
      <div class="ms-card" id="msShortcuts"></div>`;
    const join = $('profileJoinBox');
    if (join) $('msJoinSlot').appendChild(join);
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? 'Bonsoir' : h < 18 ? 'Bonjour' : 'Bonsoir';
  }

  function renderHello() {
    const first = (state.user && state.user.firstName) || 'vous';
    $('msHelloTitle').textContent = `${greeting()} ${first}`;
    const steps = computeSteps();
    const done = steps.filter((s) => s.done).length;
    let text;
    if (done === steps.length) text = 'Vous avez parcouru toutes les étapes. Continuez d\'explorer, de poser des questions et de saisir les opportunités.';
    else if (done === 0) text = 'Bienvenue dans votre espace. Il vous guide pas à pas : on vous indique toujours la prochaine étape, vous avancez à votre rythme.';
    else text = `Vous avez déjà fait ${done} étape${done > 1 ? 's' : ''} sur ${steps.length}. Voici la suite.`;
    $('msHelloText').textContent = text;
  }

  // Étapes du parcours, dans l'ordre le plus utile pour un jeune qui s'oriente
  function computeSteps() {
    const mentoring = state.mentoring || {};
    const hasMentor = (mentoring.mentorships || []).length > 0;
    const steps = [
      { id: 'situation', label: 'Dire qui vous êtes', done: Boolean(state.profileType) },
      { id: 'riasec', label: 'Passer le test RIASEC', done: Boolean(state.riasec), href: 'test-riasec.html' },
      { id: 'metiers', label: 'Garder des métiers en favori', done: state.favJobs.length > 0, href: state.riasec ? 'test-riasec.html?resultat' : 'job.html' },
      { id: 'ressource', label: 'Suivre une opportunité', done: state.outcomes.length > 0 || state.oppFavs.length > 0, href: 'ressources.html' },
      { id: 'formation', label: 'S\'inscrire à une formation', done: state.formations.length > 0, href: 'formations.html' },
    ];
    if (state.isVisitor) steps.push({ id: 'adhesion', label: 'Rejoindre le club', done: false, href: '#accueil' });
    else steps.push({ id: 'mentor', label: 'Être accompagné(e) par un mentor', done: hasMentor || (mentoring.request && mentoring.request.status === 'PENDING'), href: '#mentor' });
    return steps;
  }

  function nextStepCard() {
    const steps = computeSteps();
    const next = steps.find((s) => !s.done);
    const box = $('msNext');
    if (!next) {
      box.innerHTML = `<div class="ms-next"><div class="ms-next-icon" aria-hidden="true">🌟</div><div><div class="ms-next-label">Bravo</div><h3>Vous avez fait le tour des étapes</h3><p>Continuez sur votre lancée : posez une question à la communauté, partagez votre expérience ou aidez un autre jeune.</p></div><a class="ms-btn ms-btn-gold" href="forum.html">Aller au forum</a></div>`;
      return;
    }
    const COPY = {
      situation: ['🙋', 'Dites-nous qui vous êtes', 'Votre situation nous permet d\'adapter les pistes qu\'on vous propose. Choisissez ce qui vous ressemble :'],
      riasec: ['🧭', 'Découvrez votre profil d\'intérêts', 'Le test RIASEC prend 5 à 10 minutes. Vous obtenez votre code de Holland et des métiers classés pour vous.'],
      metiers: ['💼', state.riasec ? 'Explorez les métiers qui vous correspondent' : 'Explorez les métiers', state.riasec ? 'Votre profil est prêt : voyez les métiers classés par affinité et gardez ceux qui vous inspirent en favori.' : 'Parcourez les 21 familles professionnelles et gardez en favori les métiers qui vous inspirent.'],
      ressource: ['🎯', 'Repérez une opportunité à saisir', 'Concours, bourses, programmes : gardez une fiche en favori ou suivez votre candidature pour ne rien manquer.'],
      formation: ['📚', 'Développez une compétence', 'Choisissez une formation ou un atelier du club et inscrivez-vous.'],
      mentor: ['🤝', 'Faites-vous accompagner par un mentor', 'Un mentor vous aide à fixer des objectifs et à avancer étape par étape. Il suffit de faire une demande.'],
      adhesion: ['🏛️', 'Rejoignez le club pour être accompagné(e)', 'En devenant adhérent·e, vous accèdez aux formations, au mentorat, au salon et aux réunions.'],
    };
    const [icon, title, text] = COPY[next.id];
    let action = '';
    if (next.id === 'situation') {
      action = `<div class="ms-chips" id="msSituationChips" role="group" aria-label="Ma situation">${TYPES.map((t) => `<button type="button" class="ms-chip" data-type="${t.value}" aria-pressed="false">${t.icon} ${esc(t.label)}</button>`).join('')}</div>`;
    } else if (next.id === 'adhesion') {
      action = '<button type="button" class="ms-btn ms-btn-gold" id="msJoinGo">Faire ma demande d\'adhésion</button>';
    } else {
      action = `<a class="ms-btn ms-btn-gold" href="${next.href}" data-next="${next.id}">Commencer →</a>`;
    }
    box.innerHTML = `<div class="ms-next" role="region" aria-label="Votre prochaine étape"><div class="ms-next-icon" aria-hidden="true">${icon}</div><div><div class="ms-next-label">Votre prochaine étape</div><h3>${esc(title)}</h3><p>${esc(text)}</p>${next.id === 'situation' ? action : ''}</div>${next.id === 'situation' ? '<span></span>' : action}</div>`;
    box.querySelectorAll('#msSituationChips .ms-chip').forEach((b) => b.addEventListener('click', () => saveSituation(b.dataset.type, b)));
    const jg = $('msJoinGo');
    if (jg) jg.addEventListener('click', () => { const j = $('profileJoinBox'); if (j) { j.scrollIntoView({ behavior: 'smooth', block: 'center' }); const t = $('profileJoinMotivation'); if (t) t.focus({ preventScroll: true }); } });
    box.querySelectorAll('[data-next]').forEach((a) => a.addEventListener('click', () => track('next_step_click', a.dataset.next)));
  }

  async function saveSituation(type, btn) {
    document.querySelectorAll('#msSituationChips .ms-chip').forEach((b) => { b.disabled = true; b.setAttribute('aria-pressed', String(b === btn)); });
    try {
      await window.Api.request('/me/profile', { method: 'PUT', body: JSON.stringify({ profileType: type }) });
      state.profileType = type;
      try { localStorage.setItem('mdt_profile_type', type); } catch (_) { /* stockage indisponible */ }
      const sel = $('sideProfileType'); if (sel) sel.value = type;
      track('situation_set', type);
      renderHome();
    } catch (_) {
      document.querySelectorAll('#msSituationChips .ms-chip').forEach((b) => { b.disabled = false; b.setAttribute('aria-pressed', 'false'); });
      const p = $('msNext').querySelector('p'); if (p) p.textContent = 'Impossible d\'enregistrer pour le moment. Réessayez dans un instant.';
    }
  }

  function renderProgress() {
    const steps = computeSteps();
    const done = steps.filter((s) => s.done).length;
    const pct = Math.round((done / steps.length) * 100);
    const list = steps.map((s) => {
      const inner = `<b class="ms-step-dot" aria-hidden="true">${s.done ? '✓' : ''}</b><span>${esc(s.label)}${s.done ? '<span class="sr-only"> (fait)</span>' : ''}</span>`;
      return s.done || !s.href ? `<li class="ms-step${s.done ? ' done' : ''}">${inner}</li>` : `<li><a class="ms-step" href="${s.href}">${inner}</a></li>`;
    }).join('');
    const html = `<div class="ms-progress"><div class="ms-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Avancement de votre parcours"><div class="ms-bar-fill" style="width:${pct}%">&nbsp;</div></div><strong>${done} / ${steps.length}</strong></div><ul class="ms-steps" style="list-style:none;padding:0;margin:0;">${list}</ul>`;
    $('msProgress').innerHTML = html;
    const full = slot('parcours') && $('msParcoursProgress');
    if (full) full.innerHTML = html;
  }

  function renderNeeds() {
    const box = $('msNeeds');
    box.innerHTML = `<div class="ms-card-head"><h3>De quoi avez-vous besoin aujourd'hui ?</h3></div><div class="ms-chips" role="group" aria-label="Mon besoin du jour">${NEEDS.map((n) => `<button type="button" class="ms-chip" data-need="${n.id}" aria-pressed="false">${esc(n.label)}</button>`).join('')}</div><div id="msNeedAnswer" aria-live="polite"></div>`;
    box.querySelectorAll('[data-need]').forEach((b) => b.addEventListener('click', () => {
      const need = NEEDS.find((n) => n.id === b.dataset.need);
      box.querySelectorAll('[data-need]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      $('msNeedAnswer').innerHTML = `<div class="ms-answer"><p>${esc(need.text)}</p><div class="ms-actions">${need.actions.map(([label, href, primary]) => `<a class="ms-btn${primary ? ' ms-btn-gold' : ''}" href="${href}">${esc(label)}</a>`).join('')}</div></div>`;
      track('need_click', need.id);
    }));
  }

  // Séances et réunions à venir (agenda)
  function agendaItems() {
    const items = [];
    ((state.mentoring && state.mentoring.mentorships) || []).forEach((m) => {
      (m.upcomingSessions || []).forEach((s) => items.push({ at: s.scheduledAt, title: s.topic || 'Séance de mentorat', sub: `avec ${m.mentor.fullName}${s.place ? ' · ' + s.place : ''}`, href: '#mentor', kind: 'mentor' }));
    });
    (state.meetings || []).filter((m) => m.status === 'UPCOMING' || m.status === 'LIVE').forEach((m) => {
      items.push({ at: m.startsAt, title: m.title, sub: `Réunion · ${m.organizer}`, href: 'reunions.html', kind: 'meeting', live: m.status === 'LIVE' });
    });
    return items.sort((a, b) => new Date(a.at) - new Date(b.at));
  }

  function itemHtml(it) {
    const d = new Date(it.at);
    return `<a class="ms-item" href="${it.href}"><span class="ms-item-date" aria-hidden="true"><b>${d.getDate()}</b><small>${d.toLocaleDateString('fr-FR', { month: 'short' })}</small></span><span class="ms-item-body"><strong>${esc(it.title)}${it.live ? '<span class="ms-live">EN DIRECT</span>' : ''}</strong><small>${esc(fmtDay(it.at))} à ${esc(fmtHour(it.at))} · ${esc(it.sub)}</small></span></a>`;
  }

  function renderSoon() {
    const items = agendaItems().slice(0, 3);
    $('msSoon').innerHTML = `<div class="ms-card-head"><h3>À venir</h3><a class="ms-link" href="#agenda">Tout l'agenda</a></div>` + (items.length
      ? `<div class="ms-list">${items.map(itemHtml).join('')}</div>`
      : '<p class="ms-empty">Rien de prévu pour le moment. Quand vous aurez une séance de mentorat ou une réunion, elle apparaîtra ici.</p>');
  }

  function renderAgenda() {
    const s = slot('agenda');
    const items = agendaItems();
    s.innerHTML = items.length
      ? `<div class="ms-list">${items.map(itemHtml).join('')}</div>`
      : '<div class="ms-card"><p class="ms-empty">Aucune séance ni réunion à venir. Les séances planifiées avec votre mentor et les réunions auxquelles vous êtes invité(e) s\'afficheront ici.</p></div>';
  }

  function alerts() {
    const out = [];
    const live = (state.meetings || []).find((m) => m.status === 'LIVE');
    if (live) out.push(['🔴', `La réunion « ${live.title} » est en cours`, 'Rejoindre', 'reunions.html']);
    ((state.mentoring && state.mentoring.mentorships) || []).forEach((m) => {
      const soon = (m.upcomingSessions || []).find((s) => new Date(s.scheduledAt) - Date.now() < 36 * 3600000);
      if (soon) {
        const when = new Date(soon.scheduledAt);
        const tomorrow = new Date(Date.now() + 86400000);
        const day = when.toDateString() === new Date().toDateString() ? 'aujourd\'hui' : when.toDateString() === tomorrow.toDateString() ? 'demain' : fmtDay(when);
        out.push(['📅', `Séance avec ${m.mentor.fullName} ${day} à ${fmtHour(when)}`, 'Voir', '#mentor']);
      }
      if ((m.toReview || []).length) out.push(['✍️', 'Donnez votre avis sur votre dernière séance : ça aide votre mentor', 'Donner mon avis', '#mentor']);
    });
    if (state.listen.unread > 0) out.push(['🗨️', `Le club vous a répondu (${state.listen.unread} message${state.listen.unread > 1 ? 's' : ''})`, 'Lire', '#ecoute']);
    if (state.unread > 0) out.push(['🔔', `${state.unread} notification${state.unread > 1 ? 's' : ''} non lue${state.unread > 1 ? 's' : ''}`, 'Lire', '#notifications']);
    return out.slice(0, 3);
  }

  function renderAlerts() {
    const list = alerts();
    $('msAlerts').innerHTML = list.length ? `<div class="ms-list" role="region" aria-label="À ne pas manquer">${list.map(([i, t, cta, href]) => `<a class="ms-item unread" href="${href}"><span aria-hidden="true" style="font-size:1.3rem">${i}</span><span class="ms-item-body"><strong>${esc(t)}</strong></span><span class="ms-link">${esc(cta)} →</span></a>`).join('')}</div>` : '';
  }

  function renderForYou() {
    const picks = SUGGEST[state.profileType] || SUGGEST.DEFAULT;
    const label = (TYPES.find((t) => t.value === state.profileType) || {}).label;
    $('msForYou').innerHTML = `<div class="ms-card-head"><h3>Pour vous</h3>${label ? `<small class="ms-empty">${esc(label)}</small>` : ''}</div><div class="ms-tiles">${picks.map(([i, t, d, h]) => `<a class="ms-tile" href="${h}"><span class="ms-tile-icon" aria-hidden="true">${i}</span><strong>${esc(t)}</strong><small>${esc(d)}</small></a>`).join('')}</div>`;
  }

  function renderShortcuts() {
    const tiles = [
      ['🧭', 'Test RIASEC', state.riasec ? `Votre profil : ${state.riasec.code}` : 'Découvrez votre profil', state.riasec ? 'test-riasec.html?resultat' : 'test-riasec.html'],
      ['💼', 'Métiers', '21 familles, plus de 500 métiers', 'job.html'],
      ['🎓', 'Formations', 'Ateliers et programmes', 'formations.html'],
      ['🎯', 'Ressources', 'Concours, bourses, guides', 'ressources.html'],
      ['🤝', 'Mentors', 'Ils vous accompagnent', 'mentors.html'],
      ['💬', 'Forum', 'Posez votre question', 'forum.html'],
    ];
    tiles.push(['🗨️', 'Salon et groupes', state.isVisitor ? 'Annonces et groupes où demander à entrer' : 'Discutez, rejoignez un groupe, appelez', 'salon.html']);
    $('msShortcuts').innerHTML = `<div class="ms-card-head"><h3>Raccourcis</h3></div><div class="ms-tiles">${tiles.map(([i, t, d, h]) => `<a class="ms-tile" href="${h}"><span class="ms-tile-icon" aria-hidden="true">${i}</span><strong>${esc(t)}</strong><small>${esc(d)}</small></a>`).join('')}</div>`;
  }

  function renderHome() {
    renderHello(); renderAlerts(); nextStepCard(); renderProgress(); if (!$('msNeeds').firstChild) renderNeeds(); renderSoon(); renderForYou(); renderShortcuts();
    renderAgenda();
    renderParcours();
    renderFavoris();
    renderMentorFallback();
  }

  // ---------- Panneaux annexes ----------
  function buildOtherPanels() {
    // Parcours : avancement + test + profil d'orientation
    slot('parcours').innerHTML = '<div class="ms-card"><div class="ms-card-head"><h3>Mon avancement</h3></div><div id="msParcoursProgress"></div></div>';
    move('profileRiasecBox', 'parcours');
    move('profileSurveyBox', 'parcours');
    move('profileFormationsBox', 'formations');
    // Mentor : l'ancienne boîte (si le compte y a droit) + un message clair sinon
    const m = slot('mentor');
    m.innerHTML = '<div id="msMentorFallback"></div>';
    move('profileMentorshipBox', 'mentor');
    // Favoris : métiers (ancienne boîte) + ressources suivies
    slot('favoris').innerHTML = '<div id="msFavOpps"></div>';
    move('profileFavoritesBox', 'favoris');
    // Agenda, notifications : rendus par le script
    slot('notifications').innerHTML = '<div id="msNotifList"></div>';
    // Parler au club : canal d'écoute
    slot('ecoute').innerHTML = '<div id="msEcoute"></div>';
    // Communauté
    const c = slot('communaute');
    c.innerHTML = `<div id="msCProfile"></div><div id="msActivity"></div><div class="ms-tiles">
      <a class="ms-tile" href="communaute.html"><span class="ms-tile-icon" aria-hidden="true">🏠</span><strong>L'accueil de la communauté</strong><small>Tout ce qui se passe, au même endroit.</small></a>
      <a class="ms-tile" href="forum-create.html"><span class="ms-tile-icon" aria-hidden="true">✍️</span><strong>Poser une question</strong><small>La communauté vous répond.</small></a>
      <a class="ms-tile" href="forum.html"><span class="ms-tile-icon" aria-hidden="true">💬</span><strong>Discussions actives</strong><small>Lisez et participez.</small></a>
      <a class="ms-tile" href="salon.html"><span class="ms-tile-icon" aria-hidden="true">👥</span><strong>Salon et groupes</strong><small>Annonces, groupes de votre domaine, appels.</small></a>
      <a class="ms-tile" href="blog.html"><span class="ms-tile-icon" aria-hidden="true">📰</span><strong>Blog</strong><small>Conseils et témoignages.</small></a>
      <a class="ms-tile" href="communaute.html"><span class="ms-tile-icon" aria-hidden="true">🌍</span><strong>Toute la communauté</strong><small>Salon, réunions, salon annuel.</small></a></div>`;
    move('profileForumBox', 'communaute');
    // Espaces liés à une fonction
    ['profileBureauBox', 'profileMentorBox', 'profileSalonBox', 'profileMeetingsBox'].forEach((id) => move(id, 'espaces'));
    slot('espaces').insertAdjacentHTML('beforeend', '<div id="msAdminTile"></div>');
    // Compte
    move('profileAccountBox', 'compte');
  }

  // ---------- Modifier son nom (Mon compte) ----------
  function initNameEdit() {
    const toggle = $('msNameToggle'); const form = $('msNameForm');
    if (!toggle || !form) return;
    const msg = (t, bad) => { const el = $('msNameMsg'); el.style.color = bad ? '#b91c1c' : '#166534'; el.textContent = t; };
    const setOpen = (open) => { form.hidden = !open; form.style.display = open ? 'flex' : 'none'; toggle.setAttribute('aria-expanded', String(open)); };
    toggle.addEventListener('click', () => {
      const open = form.hidden;
      if (open) { $('msFirstName').value = state.user.firstName || ''; $('msLastName').value = state.user.lastName || ''; }
      setOpen(open);
      if (open) $('msFirstName').focus();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const firstName = $('msFirstName').value.trim(); const lastName = $('msLastName').value.trim();
      if (firstName.length < 2 || lastName.length < 2) { msg('Le prénom et le nom doivent contenir au moins 2 caractères.', true); return; }
      const btn = $('msNameSave'); btn.disabled = true;
      try {
        const r = await window.Api.request('/auth/me/name', { method: 'PUT', body: JSON.stringify({ firstName, lastName }) });
        const u = (r && r.data) || { firstName, lastName };
        state.user = Object.assign({}, state.user, { firstName: u.firstName, lastName: u.lastName });
        const cached = readJson('currentUser', null);
        if (cached) { try { localStorage.setItem('currentUser', JSON.stringify(Object.assign({}, cached, { firstName: u.firstName, lastName: u.lastName }))); } catch (_) { /* stockage */ } }
        const h = $('profileFullName'); if (h) h.textContent = `${u.firstName} ${u.lastName}`.trim();
        setOpen(false); msg('Votre nom a été mis à jour.'); toggle.focus();
      } catch (err) { msg((err && err.message) || 'Enregistrement impossible, réessaie.', true); }
      btn.disabled = false;
    });
  }

  // ---------- Mon profil communautaire : une seule identité pour le forum, les groupes et le salon ----------
  function renderCommunityProfile() {
    const box = $('msCProfile');
    if (!box) return;
    const p = state.activity && state.activity.profile;
    if (!p) { box.innerHTML = ''; return; }
    const earned = p.badges.filter((b) => b.earned);
    const todo = p.badges.filter((b) => !b.earned);
    const stat = p.counts ? `<ul class="ms-cp-stats" aria-label="Mon activité en chiffres"><li><b>${p.counts.questions}</b><span>question${p.counts.questions > 1 ? 's' : ''} posée${p.counts.questions > 1 ? 's' : ''}</span></li><li><b>${p.counts.helps}</b><span>coup${p.counts.helps > 1 ? 's' : ''} de main</span></li><li><b>${p.counts.recognized}</b><span>réponse${p.counts.recognized > 1 ? 's' : ''} reconnue${p.counts.recognized > 1 ? 's' : ''}</span></li></ul>` : '';
    box.innerHTML = `<div class="ms-card ms-cp">
      <div class="ms-card-head"><h3>Mon profil communautaire</h3></div>
      <p class="ms-hint" style="margin:0 0 0.8rem;">Le même pseudonyme vous représente au forum et dans les échanges de la communauté. Vos badges d'entraide s'affichent à côté de vos réponses ; les autres restent privés.</p>
      <form class="ms-cp-form" id="msCpForm" novalidate>
        <label for="msCpName"><strong>Mon pseudonyme</strong></label>
        <div class="ms-cp-row"><input type="text" id="msCpName" maxlength="32" minlength="2" autocomplete="nickname" placeholder="Ex. : Étoile du Sahel" value="${esc(p.displayName || '')}"><button type="submit" class="ms-btn" id="msCpSave">Enregistrer</button></div>
        <p class="ms-hint">Il remplace votre nom et votre photo sur vos publications du forum. Laissez vide pour utiliser votre prénom.</p>
        <label class="ms-cp-check"><input type="checkbox" id="msCpSpot"${p.spotlightOptIn ? ' checked' : ''}> <span>Autoriser l'affichage d'un « membre de la semaine » sur la page d'accueil (si mes réponses sont reconnues)</span></label>
        <p class="ms-hint" id="msCpStatus" role="status" aria-live="polite"></p>
      </form>
      ${stat}
      <h4 class="ms-cp-h">Mes badges <small>${earned.length}/${p.badges.length}</small></h4>
      <ul class="ms-badges">${earned.map((b) => `<li class="ms-badge is-earned"><span class="ms-badge-ico" aria-hidden="true">${b.icon}</span><span><strong>${esc(b.label)}</strong><small>Obtenu${b.public ? ' · visible au forum' : ''}</small></span></li>`).join('')}${todo.map((b) => `<li class="ms-badge"><span class="ms-badge-ico" aria-hidden="true">${b.icon}</span><span><strong>${esc(b.label)}${b.progress ? ` <em>${esc(b.progress)}</em>` : ''}</strong><small>${b.url ? `<a href="${esc(b.url)}">${esc(b.hint)}</a>` : esc(b.hint)}</small></span></li>`).join('')}</ul>
    </div>`;
    const status = (msg, bad) => { const el = $('msCpStatus'); el.style.color = bad ? '#b91c1c' : ''; el.textContent = msg; };
    const save = async (fields, okMsg) => {
      try {
        const r = await window.Api.request('/forum/profile', { method: 'PUT', body: JSON.stringify(fields) });
        if (r && r.data) { p.displayName = r.data.forumDisplayName || null; p.spotlightOptIn = Boolean(r.data.forumSpotlightOptIn); }
        status(okMsg); return true;
      } catch (err) { status((err && err.message) || 'Enregistrement impossible, réessaie.', true); return false; }
    };
    $('msCpForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = $('msCpName').value.trim();
      if (v && v.length < 2) { status('Le pseudonyme doit contenir au moins 2 caractères.', true); return; }
      const btn = $('msCpSave'); btn.disabled = true;
      await save({ forumDisplayName: v || null }, v ? 'Pseudonyme enregistré.' : 'Pseudonyme retiré : votre prénom sera utilisé.');
      btn.disabled = false;
    });
    $('msCpSpot').addEventListener('change', async (e) => {
      const want = e.target.checked; e.target.disabled = true;
      if (!(await save({ forumSpotlightOptIn: want }, want ? 'Merci, c\'est noté.' : 'Affichage désactivé.'))) e.target.checked = !want;
      e.target.disabled = false;
    });
  }

  // ---------- Mon activité (communauté) ----------
  function renderActivity() {
    const box = $('msActivity');
    if (!box) return;
    const a = state.activity;
    if (!state.loaded.activity) { box.innerHTML = '<div class="ms-card"><h3>Mon activité</h3><p class="ms-empty">Chargement…</p></div>'; return; }
    if (!a) { box.innerHTML = ''; return; }
    const stateLabel = { solved: ['✓ Résolue', 'ok'], 'to-close': ['Des réponses : choisissez la meilleure', 'todo'], waiting: ['En attente de réponse', ''] };
    const rows = [];
    a.meetings.forEach((m) => rows.push(`<a class="ms-act-row" href="${esc(m.url)}"><span aria-hidden="true">📅</span><span><strong>${esc(m.title)}${m.live ? '<span class="ms-live">EN DIRECT</span>' : ''}</strong><small>${esc(fmtDay(m.at))} à ${esc(fmtHour(m.at))}</small></span></a>`));
    a.groups.forEach((g) => rows.push(`<a class="ms-act-row" href="${esc(g.url)}"><span aria-hidden="true">👥</span><span><strong>${esc(g.title)}</strong><small>${g.role === 'mentor' ? `Vous animez ce groupe${g.pendingCount ? ` · ${g.pendingCount} demande${g.pendingCount > 1 ? 's' : ''} à traiter` : ''}` : (g.pending ? 'Demande envoyée, en attente de validation' : 'Vous êtes membre de ce groupe')}</small></span></a>`));
    a.topics.forEach((t) => { const l = stateLabel[t.status] || ['', '']; rows.push(`<a class="ms-act-row" href="${esc(t.url)}"><span aria-hidden="true">💬</span><span><strong>${esc(t.title)}</strong><small class="${l[1] ? 'ms-act-' + l[1] : ''}">${esc(l[0])}${t.replyCount ? ` · ${t.replyCount} réponse${t.replyCount > 1 ? 's' : ''}` : ''}</small></span></a>`); });
    box.innerHTML = `<div class="ms-card ms-act">
      <div class="ms-card-head"><h3>Mon activité</h3><a class="ms-link" href="communaute.html">L'accueil du club →</a></div>
      ${rows.length ? `<div class="ms-act-list">${rows.join('')}</div>` : '<p class="ms-empty">Rien pour le moment. Posez une question, rejoignez un groupe ou inscrivez-vous à une rencontre : tout ce qui vous concerne apparaîtra ici.</p>'}
      <label class="ms-act-digest"><input type="checkbox" id="msDigest"${a.digestOptIn ? ' checked' : ''}> <span><strong>Recevoir le résumé de la semaine</strong><small>Un seul e-mail le lundi : discussions, nouveaux articles et rencontres à venir. Vous pouvez l'arrêter à tout moment.</small></span></label>
      <p class="ms-hint" id="msDigestStatus" role="status" aria-live="polite"></p>
    </div>`;
    $('msDigest').addEventListener('change', async (e) => {
      const st = $('msDigestStatus'); const want = e.target.checked; e.target.disabled = true;
      try {
        await window.Api.request('/forum/profile', { method: 'PUT', body: JSON.stringify({ forumDigestOptIn: want }) });
        a.digestOptIn = want; st.textContent = want ? 'C\'est noté : vous recevrez le résumé chaque lundi.' : 'Résumé désactivé.';
      } catch (err) { e.target.checked = !want; st.textContent = (err && err.message) || 'Enregistrement impossible, réessaie.'; }
      e.target.disabled = false;
    });
  }

  function renderParcours() { renderProgress(); }

  function renderMentorFallback() {
    const box = $('msMentorFallback');
    if (!box) return;
    const legacy = $('profileMentorshipBox');
    const m = state.mentoring;
    const legacyShown = legacy && !legacy.hidden;
    if (legacyShown) { box.innerHTML = ''; return; }
    if (!state.loaded.mentoring) { box.innerHTML = '<div class="ms-card"><p class="ms-empty">Chargement…</p></div>'; return; }
    box.innerHTML = state.isVisitor || !(m && m.isAdherent)
      ? '<div class="ms-card"><h3>Le mentorat est réservé aux adhérents</h3><p class="ms-empty">En rejoignant le club, vous pouvez demander un mentor qui vous accompagne avec des objectifs et des étapes. En attendant, vous pouvez découvrir les mentors du club.</p><p style="margin:0.8rem 0 0;display:flex;gap:0.5rem;flex-wrap:wrap;"><a class="ms-btn ms-btn-gold" href="#accueil">Rejoindre le club</a><a class="ms-btn" href="mentors.html">Voir les mentors</a></p></div>'
      : '<div class="ms-card"><p class="ms-empty">Votre suivi de mentorat apparaîtra ici.</p></div>';
  }

  function renderFavoris() {
    const box = $('msFavOpps');
    if (!box) return;
    const STATUS = { APPLIED: 'Candidature envoyée', SUCCEEDED: 'Retenu·e 🎉', NOT_SELECTED: 'Non retenu·e', DID_NOT_APPLY: 'Pas candidaté' };
    const outcomes = state.outcomes.map((o) => `<a class="ms-item" href="ressource.html?${o.opportunity && o.opportunity.slug ? 'slug=' + encodeURIComponent(o.opportunity.slug) : 'id=' + encodeURIComponent(o.opportunityId || '')}"><span class="ms-item-body"><strong>${esc((o.opportunity && o.opportunity.title) || 'Opportunité')}</strong><small>${esc(STATUS[o.status] || o.status)}</small></span><span class="ms-link">Ouvrir →</span></a>`).join('');
    box.innerHTML = `<div class="ms-card"><div class="ms-card-head"><h3>🎯 Mes candidatures et opportunités suivies</h3><a class="ms-link" href="ressources.html">Voir les ressources</a></div>${outcomes ? `<div class="ms-list">${outcomes}</div>` : '<p class="ms-empty">Vous ne suivez encore aucune opportunité. Ouvrez une fiche de la rubrique Ressources pour indiquer où vous en êtes : on vous relancera au bon moment.</p>'}${state.oppFavs.length ? `<p class="ms-empty" style="margin-top:0.7rem;">Vous avez aussi ${state.oppFavs.length} fiche${state.oppFavs.length > 1 ? 's' : ''} gardée${state.oppFavs.length > 1 ? 's' : ''} en favori dans <a href="ressources.html">Ressources</a>.</p>` : ''}</div>`;
  }

  // ---------- Notifications ----------
  function renderNotifs() {
    const cnt = $('msNotifCount');
    if (cnt) { cnt.hidden = state.unread <= 0; cnt.textContent = state.unread > 99 ? '99+' : String(state.unread); }
    const box = $('msNotifList');
    if (!box) return;
    if (!state.loaded.notifs) { box.innerHTML = '<div class="ms-card"><p class="ms-empty">Chargement…</p></div>'; return; }
    if (!state.notifs.length) { box.innerHTML = '<div class="ms-card"><p class="ms-empty">Aucune notification pour le moment. Les réponses à vos questions, les rappels et les invitations arriveront ici.</p></div>'; return; }
    box.innerHTML = `<div class="ms-card-head" style="margin-bottom:0.6rem"><span class="ms-empty">${state.unread ? state.unread + ' non lue' + (state.unread > 1 ? 's' : '') : 'Tout est lu'}</span>${state.unread ? '<button type="button" class="ms-link" id="msReadAll">Tout marquer comme lu</button>' : ''}</div><div class="ms-list">${state.notifs.map((n) => {
      const date = new Date(n.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
      const tag = n.url ? 'a' : 'div';
      return `<${tag} class="ms-item${n.isRead ? '' : ' unread'}" ${n.url ? `href="${esc(n.url)}"` : ''} data-nid="${esc(n.id)}"><span class="ms-item-body"><strong>${esc(n.title)}</strong><small>${esc(n.message)} · ${esc(date)}</small></span></${tag}>`;
    }).join('')}</div>`;
    const all = $('msReadAll');
    if (all) all.addEventListener('click', async () => {
      all.disabled = true;
      try { await window.Api.request('/notifications/read-all', { method: 'PATCH' }); state.notifs.forEach((n) => { n.isRead = true; }); state.unread = 0; renderNotifs(); renderAlerts(); } catch (_) { all.disabled = false; }
    });
    box.querySelectorAll('[data-nid]').forEach((el) => el.addEventListener('click', () => {
      const n = state.notifs.find((x) => x.id === el.dataset.nid);
      if (n && !n.isRead) { n.isRead = true; state.unread = Math.max(0, state.unread - 1); window.Api.request(`/notifications/${encodeURIComponent(n.id)}/read`, { method: 'PATCH' }).catch(() => {}); }
    }));
  }
  function markNotifsSeen() { renderNotifs(); }


  // ---------- Parler au club (canal d'écoute) ----------
  const ECOUTE_STATE = { OPEN: 'En attente de réponse', ANSWERED: 'Le club a répondu', CLOSED: 'Clos' };
  const fmtDate = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' · ' + fmtHour(d);

  function renderEcoute() {
    const box = $('msEcoute');
    if (!box) return;
    const L = state.listen;
    const cnt = $('msEcouteCount');
    if (cnt) { cnt.hidden = L.unread <= 0; cnt.textContent = String(L.unread); }
    if (state.openThread) { renderThread(box); return; }
    const topics = Object.entries(L.topics || {});
    const threads = L.threads || [];
    box.innerHTML = `
      <div class="ms-card">
        <div class="ms-private"><span aria-hidden="true">🔒</span><span>Votre message est lu <strong>uniquement par la Présidence du club</strong>. Nous vous répondons ici, dans votre espace, et vous recevez une notification.</span></div>
        <form class="ms-form" id="msEcouteForm" novalidate>
          <label for="msEcouteTopic">De quoi voulez-vous parler ?</label>
          <select id="msEcouteTopic" required>${topics.length ? topics.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('') : '<option value="AUTRE">Autre sujet</option>'}</select>
          <label for="msEcouteMsg">Votre message</label>
          <textarea id="msEcouteMsg" maxlength="2000" placeholder="Explique-nous avec vos mots. Il n'y a pas de mauvaise question." required></textarea>
          <div class="ms-form-row"><span class="ms-hint" id="msEcouteCount2">0 / 2000</span><button type="submit" class="ms-btn ms-btn-gold" id="msEcouteSend">Envoyer au club</button></div>
          <p class="ms-hint" id="msEcouteMsgStatus" role="status" aria-live="polite"></p>
        </form>
      </div>
      <div class="ms-card">
        <div class="ms-card-head"><h3>Mes conversations</h3></div>
        ${threads.length ? `<div class="ms-list">${threads.map((t) => `<button type="button" class="ms-thread${t.unread ? ' unread' : ''}" data-thread="${esc(t.id)}"><span class="ms-thread-body"><strong>${esc(t.topicLabel)}</strong><small>${esc(t.preview)}</small></span><span class="ms-state" data-s="${esc(t.status)}">${esc(ECOUTE_STATE[t.status] || t.status)}</span></button>`).join('')}</div>` : '<p class="ms-empty">Vous n\'avez pas encore écrit au club. Votre première conversation apparaîtra ici.</p>'}
      </div>`;
    const ta = $('msEcouteMsg');
    ta.addEventListener('input', () => { $('msEcouteCount2').textContent = `${ta.value.length} / 2000`; });
    $('msEcouteForm').addEventListener('submit', sendThread);
    box.querySelectorAll('[data-thread]').forEach((b) => b.addEventListener('click', () => openThread(b.dataset.thread)));
  }

  async function reloadEcoute() {
    try {
      const r = await window.Api.request('/listening/threads');
      if (r && r.data) { state.listen = { threads: r.data.threads || [], topics: r.data.topics || {}, unread: r.data.unread || 0 }; }
    } catch (_) { /* on garde l'état affiché */ }
    state.loaded.ecoute = true;
    renderEcoute(); renderAlerts();
  }

  async function sendThread(e) {
    e.preventDefault();
    const status = $('msEcouteMsgStatus'); const btn = $('msEcouteSend'); const msg = $('msEcouteMsg').value.trim();
    if (msg.length < 10) { status.textContent = 'Écrivez au moins 10 caractères pour que nous puissions vous répondre.'; status.style.color = '#b91c1c'; return; }
    btn.disabled = true; status.style.color = '#475569'; status.textContent = 'Envoi…';
    try {
      const r = await window.Api.request('/listening/threads', { method: 'POST', body: JSON.stringify({ topic: $('msEcouteTopic').value, message: msg }) });
      track('ecoute_send', $('msEcouteTopic').value);
      await reloadEcoute();
      state.openThread = r.data.id;
      await openThread(r.data.id, true);
    } catch (err) {
      btn.disabled = false; status.style.color = '#b91c1c'; status.textContent = err.message || 'Envoi impossible pour le moment.';
    }
  }

  async function openThread(id, justSent) {
    state.openThread = id;
    const box = $('msEcoute');
    box.innerHTML = '<div class="ms-card"><p class="ms-empty">Chargement…</p></div>';
    try {
      const r = await window.Api.request(`/listening/threads/${encodeURIComponent(id)}`);
      state.threadData = r.data; state.justSent = Boolean(justSent);
    } catch (err) { state.openThread = null; box.innerHTML = `<div class="ms-card"><p class="ms-empty">${esc(err.message || 'Conversation introuvable.')}</p></div>`; return; }
    renderThread(box);
    await reloadEcoute();
  }

  function renderThread(box) {
    const t = state.threadData;
    if (!t) { state.openThread = null; renderEcoute(); return; }
    const closed = t.status === 'CLOSED';
    box.innerHTML = `
      <div class="ms-card">
        <button type="button" class="ms-link" id="msThreadBack">← Toutes mes conversations</button>
        <div class="ms-card-head" style="margin-top:.6rem"><h3>${esc(t.topicLabel)}</h3><span class="ms-state" data-s="${esc(t.status)}">${esc(ECOUTE_STATE[t.status] || t.status)}</span></div>
        ${state.justSent ? '<div class="ms-private" role="status"><span aria-hidden="true">✅</span><span>Message envoyé. La Présidence vous répondra ici ; vous serez prévenu(e) par une notification.</span></div>' : ''}
        <div class="ms-chat" aria-live="polite">${t.messages.map((m) => `<div class="ms-bubble ${m.fromStaff ? 'staff' : 'mine'}">${esc(m.body)}<small>${m.fromStaff ? 'Le club' : 'Vous'} · ${esc(fmtDate(m.createdAt))}</small></div>`).join('')}</div>
        ${closed ? '<p class="ms-hint">Cette conversation est close. Si vous écrivez à nouveau, elle sera rouverte.</p>' : ''}
        <form class="ms-form" id="msReplyForm" novalidate>
          <label for="msReplyMsg">Votre réponse</label>
          <textarea id="msReplyMsg" maxlength="2000" placeholder="Écrivez ici…" style="min-height:90px"></textarea>
          <div class="ms-form-row"><span class="ms-hint" id="msReplyStatus" role="status" aria-live="polite"></span><button type="submit" class="ms-btn ms-btn-gold" id="msReplySend">Envoyer</button></div>
        </form>
      </div>`;
    $('msThreadBack').addEventListener('click', () => { state.openThread = null; state.threadData = null; state.justSent = false; renderEcoute(); });
    $('msReplyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = $('msReplyMsg').value.trim(); const st = $('msReplyStatus'); const btn = $('msReplySend');
      if (text.length < 10) { st.textContent = 'Au moins 10 caractères.'; st.style.color = '#b91c1c'; return; }
      btn.disabled = true; st.style.color = '#475569'; st.textContent = 'Envoi…';
      try { await window.Api.request(`/listening/threads/${encodeURIComponent(t.id)}/messages`, { method: 'POST', body: JSON.stringify({ message: text }) }); state.justSent = false; await openThread(t.id); } catch (err) { btn.disabled = false; st.style.color = '#b91c1c'; st.textContent = err.message || 'Envoi impossible.'; }
    });
  }

  // ---------- Rôles : « Mes espaces » ----------
  function renderRoles() {
    const u = state.user || {};
    const adminRoles = u.adminRoles || [];
    const isAdmin = u.role === 'ULTRA_ADMIN' || adminRoles.length > 0;
    const hasBureau = (u.bureauPositions || []).length > 0 || u.role === 'ULTRA_ADMIN';
    const isMentor = adminRoles.includes('MENTOR_EXPERT');
    const any = isAdmin || hasBureau || isMentor;
    $('msNavEspaces').hidden = !any;
    if (isAdmin) {
      const adminUrl = location.protocol === 'file:' ? '../admin-frontend/index.html' : '/admin-frontend/index.html';
      $('msAdminTile').innerHTML = `<div class="ms-card" style="margin-top:1rem"><h3>🛡️ Administration</h3><p class="ms-empty" style="margin-bottom:0.7rem">Gérez les contenus et les accès qui relèvent de votre rôle.</p><a class="ms-btn ms-btn-gold" href="${adminUrl}">Ouvrir l'administration →</a></div>`;
    }
  }

  // ---------- Chargement des données ----------
  async function load() {
    const A = window.Api;
    state.profileType = (function () { try { return localStorage.getItem('mdt_profile_type') || null; } catch (_) { return null; } })();
    const read = () => {
      const r = readJson('lmdt_riasec_result', null);
      state.riasec = r && /^[RIASEC]{3}$/.test(r.code) ? r : null;
      state.favJobs = readJson('member_favorite_jobs', []);
      state.formations = readJson('member_registered_formations', []);
      const f = readJson('opp:favorites', []);
      state.oppFavs = Array.isArray(f) ? f : Object.keys(f || {});
    };
    read();
    renderHome();
    window.addEventListener('lmdt:account-synced', () => { read(); renderHome(); });

    const safe = (p) => p.catch(() => null);
    const jobs = [
      reloadEcoute(),
      safe(A.request('/community/me')).then((r) => { state.activity = (r && r.data) || null; state.loaded.activity = true; renderCommunityProfile(); renderActivity(); }),
      safe(A.request('/me/profile')).then((r) => { if (r && r.data) { state.profileType = r.data.profileType || state.profileType; if (r.data.profileType) { try { localStorage.setItem('mdt_profile_type', r.data.profileType); } catch (_) { /* stockage */ } } } state.loaded.profile = true; renderHome(); }),
      safe(A.request('/me/outcomes')).then((r) => { state.outcomes = (r && r.data) || []; state.loaded.outcomes = true; renderHome(); }),
      safe(A.request('/notifications?limit=30')).then((r) => { state.notifs = (r && r.data) || []; state.unread = (r && r.pagination && r.pagination.unreadCount) != null ? r.pagination.unreadCount : state.notifs.filter((n) => !n.isRead).length; state.loaded.notifs = true; renderNotifs(); renderAlerts(); }),
    ];
    if (!state.isVisitor) {
      jobs.push(safe(A.mentoring.me()).then((r) => { state.mentoring = (r && r.data) || null; state.loaded.mentoring = true; renderHome(); }));
      jobs.push(safe(A.request('/meetings')).then((r) => { state.meetings = (r && r.data) || []; state.loaded.meetings = true; renderHome(); }));
    } else {
      state.loaded.mentoring = true;
      renderMentorFallback();
    }
    await Promise.all(jobs);
  }

  async function init() {
    if (!$('msShell') || !window.Api || !window.Api.isLoggedIn || !window.Api.isLoggedIn()) return; // la page d'origine redirige vers la connexion
    let user = readJson('currentUser', null);
    state.user = user || {};
    state.isVisitor = !user || user.role === 'VISITOR';
    buildPanels();
    buildHome();
    buildOtherPanels();
    renderRoles();
    renderNotifs();
    renderEcoute();
    renderActivity();
    initNameEdit();
    $('msLegacy').hidden = true; // toutes les boîtes ont été rangées dans leurs panneaux
    const legacyMentor = $('profileMentorshipBox');
    if (legacyMentor && window.MutationObserver) new MutationObserver(renderMentorFallback).observe(legacyMentor, { attributes: true, attributeFilter: ['hidden'] });
    route();
    // Le compte à jour (rôle, adhésion) arrive de l'API : on rafraîchit ce qui en dépend
    try {
      const me = await window.Api.auth.me();
      if (me && me.data) { state.user = me.data; state.isVisitor = me.data.role === 'VISITOR'; }
    } catch (_) { /* on garde le compte en cache */ }
    renderRoles();
    await load();
    // Les anciennes boîtes se remplissent après coup : on remet à jour ce qui dépend de leur visibilité
    setTimeout(renderMentorFallback, 1200);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
