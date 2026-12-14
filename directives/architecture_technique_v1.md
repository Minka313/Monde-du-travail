# Architecture technique : Le Monde du Travail (Phase 3)

Version 0.1 (brouillon). Elle accompagne [cahier_des_charges_v1.md](cahier_des_charges_v1.md). Principe : **évolution additive**, aucune table supprimée, aucune réécriture.

## 1. Architecture actuelle (constatée)
```
Navigateur (HTML + JS natif, PWA)         Admin (admin-frontend, JS natif)
        │  fetch + cookies httpOnly / jeton            │
        └───────────────► API Express (backend/src) ◄──┘
                           routes → contrôleurs → services (35) → Prisma
                                      │
                         Supabase PostgreSQL (55 modèles)
Hébergement : Vercel (api/index.js serverless + fichiers statiques, région lhr1)
Annexes : Resend (e-mail), web-push, Sentry, JaaS (visio), stockage médias Supabase
Exploitation : GitHub Actions (CI, sauvegarde hebdo chiffrée, veille horaire)
```
- Authentification **maison** (bcrypt, JWT, 2FA), indépendante de Supabase Auth. À conserver.
- Accès aux données uniquement par l'API (le frontend n'appelle jamais Supabase).
- Synchronisation légère du navigateur vers le compte via `account-sync.js` et `UserSavedData` (clé/valeur JSON).

## 2. Décisions d'architecture (ADR courts)
| # | Décision | Raison |
|---|---|---|
| A1 | Garder Express + Prisma + Vercel + Supabase | 262 commits, 50 fichiers de tests, rien ne justifie une migration |
| A2 | Rester en monolithe modulaire (un module par espace : routes, contrôleurs, services) | Équipe réduite ; simple à déployer et à reprendre |
| A3 | Pas de framework frontend maintenant | Pages légères pour mobiles à faible débit ; on isole les modules JS et on partage un noyau (`layout.js`, `frontend-api.js`) |
| A4 | Migrations **additives** uniquement, via `./scripts/migrer-prod.sh` | Zéro perte ; retour arrière simple |
| A5 | **Corrigé (2026-12-13) :** favoris, résultat RIASEC et parcours restent dans `UserSavedData` (déjà synchronisé entre appareils) ; clés ajoutées : `member_favorite_formations`, `member_favorite_mentors`, `mdt_pathway` | Les tables `Favorite` et `RiasecResult` auraient fait doublon. Les comptages d'impact passent par les événements d'analytique existants (`riasec_result`...) |
| A6 | Recherche globale en PostgreSQL (`ILIKE` insensible à la casse via Prisma, comme les services existants), sans extension ni service externe | Gratuit, assez pour quelques milliers de fiches ; moteur dédié seulement si la volumétrie l'exige |
| A7 | Sécurité par défaut : RLS activé sur toutes les tables, sans politique publique | Le backend (propriétaire) n'est pas affecté ; l'API Supabase ne peut rien exposer |

## 3. Modules et frontières
| Module | Backend | Données principales | État |
|---|---|---|---|
| Identité | `auth`, `users`, `rbac` | User, AdminRole, Permission | Existe |
| Orientation | `jobs`, RIASEC (frontend) | Job, UserSavedData | Existe ; résultats RIASEC à persister |
| Ressources | `opportunities` | Opportunity, OpportunityAlert, OpportunityReport | Existe ; renommage + règle de fraîcheur |
| Mentorat | `mentoring`, `mentorApplications`, `meetings` | MentorProfile, MentorRequest, Mentorship, MentorSession | Existe ; ajout du collectif |
| Formations | `formations` | Formation, FormationRegistration, FormationTrainer | Existe ; source + parcours |
| Communauté | `forum`, chat | Topic, Reply, ChatChannel | Existe ; groupes en V2 |
| Parcours | **nouveau** `pathways` | Pathway, PathwayStep, Favorite | À créer |
| Recherche | **nouveau** `search` | index SQL sur les tables ci-dessus | À créer |
| Impact | `analytics`, `stats` | AnalyticsEvent, AnalyticsDailyStat | Existe ; indicateurs à définir |

Règle : un module n'importe jamais les tables d'un autre ; il passe par le service de l'autre. Le **parcours** est le seul module qui référence tous les autres, par identifiants et type.

## 4. Évolutions du modèle de données (toutes additives)
```
User            + profileType (enum: LYCEEN|ETUDIANT|DIPLOME|EMPLOI|ENTREPRENEUR|AUTRE, nullable)
                + birthYear Int? (facultatif)
MentorProfile   + isPublic Boolean @default(false)      -- consentement annuaire
                + domainTags String[]                   -- remplace le texte libre `domains` (conservé)
Formation       + sourceType (LMT|PARTENAIRE|EXTERNE) @default(LMT), externalUrl String?
Favorite        id, userId, itemType (JOB|FORMATION|RESOURCE|MENTOR), itemId, createdAt
                @@unique([userId,itemType,itemId])
Pathway         id, userId, title, createdAt           -- un parcours par objectif
PathwayStep     id, pathwayId, order, itemType, itemId, status (TODO|DOING|DONE), note
MentorGroup     id, title, description, domain, mentorId, capacity, status (OPEN|CLOSED|ARCHIVED), createdById   [FAIT]
MentorGroupMember id, groupId, userId, status (PENDING|ACTIVE|REFUSED|LEFT), message  @@unique([groupId,userId])   [FAIT]
MentorGroupSession id, groupId, meetingId (unique), topic   -- réutilise Meeting (visio, invités, rappels)   [FAIT]
RiasecResult    id, userId, scores Json, topCodes String, createdAt
-- V2: Group, GroupMember, GroupPost (communauté)
```
Index : `Favorite(userId)`, `PathwayStep(pathwayId,order)`, `MentorProfile(isPublic)`, index trigramme sur `Job.title`, `Opportunity.title`, `Formation.title`.
**Relier sans casser :** les fiches existantes restent telles quelles ; `itemType + itemId` évite des clés étrangères vers chaque table (intégrité vérifiée dans le service).

## 5. Sécurité et accès
- **RLS :** migration `enable_rls_all_tables` : `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` sur chaque table du schéma `public`, sans politique. Retrait des droits `anon` / `authenticated` sur le schéma. Le backend se connecte avec le rôle propriétaire (contourne le RLS). **À exécuter après vérification de l'état réel de la base** (non vérifié à ce jour).
- **Autorisations applicatives :** inchangées (middleware RBAC + permissions). Nouvelles permissions : `mentorat.read|manage`, `communaute.moderate|manage`, `pathway.read` ; rôles d'équipe créés comme `AdminRole`.
- **Données publiques vs privées :** public = fiches métiers, ressources publiées, formations publiées, mentors `isPublic`. Privé = profil, résultats RIASEC, parcours, favoris, demandes, notes de mentors.
- **Correctifs en attente :** CORS restreint aux domaines du projet ; `JWT_SECRET` obligatoire au démarrage ; sortie progressive des jetons de `localStorage`.
- **Confidentialité :** export et suppression des données d'un membre (route + écran dans Paramètres) ; conservation définie (analytics anonymisées).
- **Fichiers :** stockage Supabase privé pour documents sensibles, public pour images ; limites de taille et de type (déjà dans `upload`).

## 6. Recherche globale
Route `GET /api/search?q=...&types=job,resource,formation,mentor,topic` : une requête par type, `unaccent(lower(titre)) ILIKE` + `similarity()` (trigramme), limite de 5 résultats par type, résultats groupés. Mentors : uniquement `isPublic`. Mise en cache courte (30 s) des requêtes fréquentes. Aucun service tiers.

## 7. Notifications et automatisations
Existant : notifications en base, push web, e-mail Resend, rappels de réunions. À ajouter : alerte « fiche à vérifier » (60 jours) au responsable ressources ; rappel d'échéance de ressource favorite (7 jours avant) ; notification de mise en relation mentor. Tâches planifiées : GitHub Actions ou cron Vercel appelant une route protégée par secret.

## 8. Environnements et déploiement
| Environnement | Base | Usage |
|---|---|---|
| Local | PostgreSQL local (CI utilise déjà `mdt_test`) | Développement et tests |
| Prévisualisation | Vercel preview + **branche de test** de la base | Validation avant production |
| Production | Supabase | `main` déployé par Vercel |
Règles : tests (`npm test`) verts avant tout push ; migrations testées en local puis `migrer-prod.sh` ; **mode maintenance** activé pour toute migration longue ou non additive et pour le basculement de navigation Opportunités vers Ressources ; je préviens avant chaque push concerné.

## 9. Sauvegarde et reprise
Existant : sauvegarde chiffrée hebdomadaire (12 conservées), veille horaire. Recommandé : passer à une sauvegarde **quotidienne**, tester une restauration complète sur une copie chaque trimestre, documenter l'objectif (perte maximale acceptée : 24 h).

## 10. Performance et mobile
Mesurer d'abord (Lighthouse mobile sur l'accueil, métiers, ressources). Pistes déjà identifiées : le catalogue métiers est chargé en JS (`catalog-lite.js` et fichiers `orientation-*-data.js`) à charger à la demande ; images en WebP ; mise en cache du service worker ; pagination des listes côté API.

## 11. Stratégie de migration et ordre d'exécution
1. Vérifier l'état réel de la base (RLS, droits) puis migration RLS (additive).
2. Correctifs CORS et JWT (code uniquement).
3. Migration « profil » : `profileType`, `MentorProfile.isPublic`, `Favorite`, `RiasecResult`.
4. Fusion Opportunités vers Ressources (front + redirections 301), **sous maintenance courte**.
5. Module `pathways` + recherche globale.
6. Mentorat collectif (`MentorGroup*`).
7. Source des formations ; règle de fraîcheur des ressources.
Chaque étape : migration additive, tests, démonstration, validation, puis push.

## 12. Avancement (2026-12-13)
- Fait en local et testé sur une base jetable : migration RLS (55 tables sur 55), `ProfileType` + `GET/PUT /api/me/profile`, `MentorProfile.isPublic` (consentement, profil complet exigé), annuaire public `GET /api/mentors`, nouvelles clés `UserSavedData`.
- Les tables `Favorite`, `Pathway`, `PathwayStep`, `RiasecResult` de la section 4 sont **abandonnées** (voir A5).
- Tests : 47 suites sur 50 passent ; `meetings` et `mentoring-sessions` échouent aussi sans ces changements (rôles de démarrage absents d'une base vierge) ; `avatar` dépend du réseau.

- Mentorat collectif (migration `20261213150000_mentorat_collectif`, API `/api/mentor-groups`, page `groupes.html`) : groupes animés par un mentor, demandes validées par le mentor ou la Présidence, places limitées, séances = réunions en visio dont les invités suivent les membres actifs. Les membres ne voient jamais la liste des autres membres. Tests : `mentor-groups.test.js` (10).

- Suivi des mentorats par objectifs (migration `20261214100000_objectifs_mentorat`, API `/api/mentorship-goals`, composant `frontend/js/mentorship-goals.js` partagé entre le profil du mentoré, l'espace mentor et l'administration) : un binôme se fixe des objectifs découpés en étapes à cocher ; l'état de l'objectif suit les étapes (une cochée = en cours, toutes = atteint). Visible du mentor, du mentoré et de la Présidence seulement ; les deux participants ajoutent et cochent, l'auteur, le mentor et la Présidence modifient ou suppriment ; accompagnement terminé = lecture seule ; limites : 12 objectifs en cours, 30 au total, 15 étapes par objectif. Tests : `mentorship-goals.test.js` (11).
- Inscriptions aux formations : interrupteur par formation (`Formation.registrationOpen`, migration `20261214200000_inscriptions_formations_interrupteur`, `PATCH /api/formations/:id/registration-open`) et interrupteur général (réglage public `formations.registrationsOpen`, `PUT /api/formations/registrations-open`). Appliqué côté serveur dans `registerCandidate` (403 « inscriptions fermées »). Commandes dans l'admin Formations (bouton par ligne + bouton général).
- Espace personnel « Mon espace » (`frontend/profile.html`, `js/my-space.js`, `css/my-space.css`) : centre de la plateforme, ouvert après connexion. Barre latérale + panneaux (#accueil, #parcours, #formations, #mentor, #favoris, #agenda, #notifications, #communaute, #espaces, #compte). L'accueil calcule la prochaine étape et l'avancement du parcours à partir des données réelles du compte (situation, test RIASEC, favoris, suivi de candidatures, inscriptions, mentorat) ; les anciennes boîtes du profil sont rangées dans les panneaux et gardent leur logique.
- Page À propos (`js/about-story.js`, `css/about-story.css`) : tout le contenu éditorial se gère dans l'admin, Vitrine & Éditorial : grandes étapes (frise pilotée par le défilement, `about.timeline_steps`), citations (`about.quotes`), domaines d'action (`about.actions`), projet phare (`about.flagship`), rythme du club (`about.rhythm`), mentors (`about.mentors`) et bureau du club (`about.team`, accord obligatoire de chaque personne, refus côté serveur sinon). Une section vide est masquée.
- Canal d'écoute (migration `20261214300000_canal_ecoute`, API `/api/listening`, tables `listening_threads` / `listening_messages`) : un membre écrit à la Présidence depuis Mon espace › « Parler au club » ; la Présidence répond depuis l'admin › « Écoute » (module `ecoute`, Ultra Admin uniquement). Fil privé, notifications dans les deux sens, garde-fous : 3 conversations en cours, 5 nouvelles par jour, 10 messages par jour et par fil.

- Administration unifiée par rôle (frontend uniquement, aucune migration) : menu rangé par domaine (Pilotage, Contenus, Mentorat & communauté, Équipe & membres, Système), blocs vides masqués ; page d'arrivée « Mon espace » (`accueil`) pour tout compte de l'équipe, avec ses espaces par domaine et des compteurs d'éléments en attente ; module « Mon espace mentor » (`espace_mentor`) pour les mentors, qui n'avaient auparavant que l'écran « Accès refusé » (la Présidence garde « Mentorat ») ; page d'arrivée = tableau de bord pour qui y a droit, sinon « Mon espace » ; libellés de rôles lisibles (« Admin Ressources », « Mentor », rôles créés par la Présidence). Les droits restent décidés par le serveur (permissions) : le menu ne fait que refléter ce que chacun peut faire. Un rôle de « valideur de ressources » se crée dans Administrateurs avec les permissions `opportunite.*` voulues.

- Fraîcheur des ressources (`opportunityFreshnessService`, branché sur le passage horaire existant, aucune migration) : chaque lundi à partir de 8 h UTC, la Présidence et les porteurs de `opportunite.update` reçoivent un rappel unique par semaine listant les fiches publiées non vérifiées depuis plus de 60 jours (une fiche close, non récurrente, n'est plus comptée). L'administration signale les mêmes fiches (seuil de 60 jours). Tests : `opportunity-freshness.test.js` (5).

- Navigation du site alignée sur les sept espaces du plan (décembre 2026) : **Accueil, Orientation** (`job.html`, avec le test RIASEC), **Formations, Mentorat** (`mentors.html` ; groupes et devenir mentor en sont des pages filles), **Communauté** (nouvelle page `communaute.html`, qui réunit forum, blog, groupes, réunions en visio et salon des membres), **Ressources, À propos**. « Mon espace » reste le bouton de connexion de l'en-tête. L'espace actif reste surligné sur les pages filles (une discussion du forum surligne « Communauté »). Le menu est dupliqué dans chaque page (et `fragments/nav.html`) : toute modification doit être répercutée partout. Pied de page : colonne « Navigation » (les sept espaces) et « Pour aller plus loin ».

## 13. Risques
| Risque | Réponse |
|---|---|
| État du RLS inconnu | Vérification en lecture seule dès que le réseau le permet |
| Dépendance à une seule personne | Documentation (ce dossier, `DOCUMENTATION.md`), tests, ADR |
| Base gratuite mise en pause ou limitée | Veille horaire existante ; passage à un plan payant si l'usage grandit |
| Données de jeunes | RLS, 2FA admin, journal d'audit, export/suppression |
| Contenu périmé | Règle de fraîcheur et alertes |
