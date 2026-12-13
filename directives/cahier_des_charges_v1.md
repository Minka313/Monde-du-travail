# Cahier des charges fonctionnel : Le Monde du Travail (Phase 2)

Version 0.1 (brouillon à valider). Il part de l'existant : on consolide, on ne reconstruit pas. Les écarts sont chiffrés par rapport au code actuel (audit du 2026-12).

## 1. Décisions déjà prises
| Sujet | Décision |
|---|---|
| Formations | Modèle hybride : formations LMT, formations de partenaires, ressources externes |
| Communauté | Hybride : réseau social, groupes et forum |
| Mentorat | Individuel **et** collectif |
| Public | Tous : lycéens, étudiants, diplômés, chercheurs d'emploi, entrepreneurs |
| Lancement | Progressif : V1, puis améliorations |
| Navigation | Pas d'onglet « Opportunités » : bourses, concours, examens et appels à candidatures vont dans **Ressources** |
| Technique | On garde Express, Prisma, Supabase et Vercel (pas de réécriture) |

## 2. Principe directeur et fil rouge
Un jeune arrive avec une question et repart avec une information fiable, une prochaine étape et une personne pour l'aider.
**Fil rouge produit : le parcours personnel.** RIASEC, puis métiers, puis formations, puis ressources (bourses, concours), puis mentor. Chaque fiche renvoie vers la suivante. C'est le principal gain d'impact : les briques existent mais restent séparées.

## 3. Utilisateurs
| Profil | Besoin principal | Rôle technique |
|---|---|---|
| Visiteur | Comprendre, explorer sans compte | `VISITOR` (profil anonyme existant) |
| Membre (lycéen, étudiant, diplômé, chercheur d'emploi, entrepreneur) | Orientation, ressources, mentor | `MEMBER` + type de profil (à ajouter) |
| Mentor | Accompagner | `MEMBER` + `MentorProfile` |
| Équipe (rôles RBAC) | Gérer son domaine | `AdminRole` + permissions |
| Super administrateur | Tout | `ULTRA_ADMIN` |

Rôles d'équipe cibles, à créer comme `AdminRole` : responsable de programme, gestionnaire de formation, responsable du mentorat, responsable des ressources, modérateur. Les permissions existent déjà par domaine (`formation.*`, `opportunite.*`, `metier.*`, `forum.moderate`, `membership.approve`...). Il manque un jeu de permissions `mentorat.*` et `communaute.*`.

## 4. Spécifications par espace

### 4.1 Accueil
- **Objectif :** en 10 secondes, dire ce que LMT apporte et mener à la bonne action.
- **Contenu :** message principal avec deux actions (« Découvrir mon profil » menant au RIASEC, « Trouver une bourse ou un concours »), accès aux 6 espaces, prochaines échéances de ressources, actualités, chiffres d'impact **réels uniquement**, partenaires.
- **Recherche globale :** métiers, formations, ressources, mentors, discussions. Une seule barre, résultats groupés par type.
- **Règle :** aucun chiffre ni fait sur le club qui ne soit pas validé par la Présidence.
- **État :** page à repenser ; la recherche globale n'existe pas.

### 4.2 Orientation
- **Existant :** RIASEC, banques de métiers par secteur, roue, fiches métier.
- **À ajouter (V1) :**
  - Résultat RIASEC sauvegardé dans « Mon orientation », avec les métiers recommandés.
  - Sur chaque fiche métier : compétences, études et formations menant au métier, ressources liées, mentors du domaine, bouton « Ajouter à mon parcours ».
  - Favoris (métiers, formations, ressources).
- **V2 :** établissements proposant les formations, témoignages de professionnels, parcours personnalisé avec étapes.
- **Règle :** le RIASEC reste « une aide à la réflexion, pas un verdict » (déjà affiché).

### 4.3 Ressources (fusion de « Opportunités »)
- **Existant :** modèle complet (organisme, éligibilité, niveaux, pays, dates, lien officiel, `lastVerifiedAt`, source, récurrence, FAQ, alertes, signalements).
- **À faire (V1) :**
  - Renommer et déplacer : `opportunites.html` devient la rubrique **Ressources**, avec filtres bourses / concours / examens / appels / programmes / guides.
  - Redirections 301 des anciennes URLs (`/opportunites`, `/opportunite?...`) pour préserver le référencement.
  - Statut affiché : ouverte, bientôt ouverte, clôturée, à vérifier (`phaseOverride` et dates existent).
  - **Règle de fraîcheur :** une fiche non vérifiée depuis 60 jours passe à « à vérifier » et alerte le responsable ressources. Aucune fiche publiée sans lien officiel (déjà testé).
  - Guides et documents téléchargeables.
- **Responsable :** responsable des ressources (permissions `opportunite.*`).

### 4.4 Mentorat
- **Existant :** profil mentor, candidature, invitation, demande, binôme individuel, séances, notes privées, signalements, réunions.
- **À ajouter :**
  - V1 : annuaire public des mentors **consentants** avec recherche par domaine (`domains` est un texte libre, à transformer en liste normalisée) ; demande de mentorat avec objectifs ; validation et mise en relation par le responsable du mentorat.
  - V1 : **mentorat collectif**, c'est-à-dire des groupes (un ou deux mentors, plusieurs mentorés) avec rencontres planifiées. Nouveau modèle : `MentorGroup` + `MentorGroupMember`.
  - V2 : suivi par objectifs et étapes (**fait**, décembre 2026), avis.
- **Règles de protection :** les mentors n'exposent pas leurs coordonnées ; échanges avec mineurs encadrés (voir 6) ; tout signalement va au responsable du mentorat.

### 4.5 Formations
- **Existant :** catalogue, inscriptions, formateurs, visio, certification (texte).
- **À ajouter :**
  - V1 : champ **source** (LMT / partenaire / externe) avec lien de redirection pour l'externe ; filtres par niveau et domaine.
  - V2 : parcours de formation avec modules et **progression** ; attestations générées (uniquement quand LMT ou le partenaire est habilité).

### 4.6 Communauté
- **Existant :** forum (sujets, réponses, likes, suivi, signalements), chat par canaux, posts.
- **À ajouter (V2) :** groupes thématiques (orientation, entrepreneuriat, IA, ingénierie, bourses...), profils membres publics avec confidentialité, fil d'actualité, projets collaboratifs.
- **Règles :** charte de conduite acceptée à l'inscription, modération (`forum.moderate`), signalement visible par tous, sanctions graduées, paramètres de confidentialité par défaut **restrictifs**.
- Pensée dès la V1 dans le modèle de données, livrée en V2.

### 4.7 À propos
Mission, vision, équipe (bureau existant), programmes, partenaires, réalisations. Tous les faits viennent de la Présidence : on n'invente aucun historique ni chiffre.

### 4.8 Mon espace
Tableau de bord (prochaines échéances, recommandations, prochaine séance), profil, orientation, formations, mentorat, favoris, notifications, paramètres (confidentialité, 2FA, export et suppression des données). Notifications et push existent déjà.

### 4.9 Administration
Existe : utilisateurs, rôles, approbations, journal d'audit, statistiques, maintenance. Fait (décembre 2026) : interface unifiée par rôle (menu par domaine, page « Mon espace », espace mentor), tableau de bord d'impact. Alertes de fraîcheur des ressources (rappel du lundi, 60 jours) : fait.

## 5. Priorités (MoSCoW)
| Priorité | Contenu |
|---|---|
| **Doit (V1)** | Sécurité (RLS, CORS, JWT) ; fusion Opportunités vers Ressources ; accueil et recherche globale ; parcours métier vers formation vers ressource vers mentor ; sauvegarde du RIASEC et favoris ; annuaire des mentors ; mentorat collectif ; rôles d'équipe ; indicateurs d'impact |
| **Devrait (V1.5)** | Type de profil à l'inscription ; règle de fraîcheur des ressources ; source des formations |
| **Pourra (V2)** | Communauté étendue ; progression de formation ; attestations ; messagerie ; établissements |
| **Plus tard (V3)** | Recommandations personnalisées ; assistant d'orientation (seulement pour un problème précis) ; intégrations partenaires |

## 6. Règles transversales
- **Mineurs :** décision du 2026-12-13 : accès libre à tous, quel que soit l'âge, sans restriction particulière pour l'instant. À réexaminer avant l'ouverture de la messagerie privée ou de la communauté étendue (V2). La modération des contenus reste en place.
- **Données personnelles :** consentement explicite pour apparaître dans l'annuaire ; export et suppression à la demande ; accès limité par rôle.
- **Mobile d'abord :** pages légères, connexion lente, mode hors ligne partiel (PWA existante).
- **Langue :** français ; prévoir un vocabulaire simple.
- **Accessibilité :** contrastes, navigation clavier, textes alternatifs.

## 7. Indicateurs de réussite
Orientation : tests terminés, parcours construits. Ressources : fiches consultées et enregistrées. Mentorat : demandes, mises en relation, séances tenues. Formations : inscriptions, participations. Communauté : membres actifs. **Indicateur principal :** nombre de jeunes réellement accompagnés (au moins un test, un parcours ou une séance), distinct des visiteurs.

## 8. Plan de changement de données (aperçu)
Aucune table supprimée. Ajouts prévus : type de profil et date de naissance ou tranche d'âge sur `User` ; `Favorite` ; `PathwayStep` (parcours) ; `MentorGroup`, `MentorGroupMember` ; source et lien externe sur `Formation` ; `Group`, `GroupMember` (V2). Chaque migration est additive et passe par `./scripts/migrer-prod.sh` après avertissement.

## 9. Questions ouvertes (à trancher par l'équipe)
1. ~~Règle pour les mineurs~~ : tranchée (accès libre, voir section 6).
2. ~~Qui valide les ressources ?~~ : les personnes à qui l'ultra administrateur accorde la permission (`opportunite.*`) depuis son espace ; fréquence de vérification proposée : 60 jours.
3. ~~Quels mentors sont publics ?~~ : seuls ceux qui cochent une case de consentement dans leur profil (`isPublic`).
4. ~~Attestations~~ : pas pour le moment (habilitation en cours) ; la fonctionnalité reste en V2, désactivée tant que LMT n'est pas habilitée.
5. Notifications par WhatsApp : souhaitées, avec quel budget ?
6. Valeurs d'impact à afficher publiquement (validées par la Présidence).
