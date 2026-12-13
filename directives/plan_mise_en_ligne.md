# Plan de mise en ligne : rénovation de décembre 2026

À suivre dans l'ordre. Durée : environ 45 minutes. **Aucun mode maintenance n'est nécessaire** : toutes les migrations sont additives (elles ajoutent, ne suppriment rien) et l'ancien code continue de fonctionner pendant qu'elles s'appliquent.

## Ce qui part en ligne
11 commits, 86 fichiers, **4 migrations** :

| Ordre | Migration | Effet |
|---|---|---|
| 1 | `20261213120000_enable_rls_all_tables` | Active le RLS sur les 55 tables existantes ; retire les droits des rôles publics de Supabase |
| 2 | `20261213130000_profil_membre_annuaire_mentors` | Colonne « situation » des membres ; consentement des mentors (tous « non publics » au départ) |
| 3 | `20261213150000_mentorat_collectif` | 3 tables : groupes, membres, séances (RLS actif) |
| 4 | `20261213170000_suivi_resultats` | 1 table : résultats déclarés (RLS actif) |

Nouveautés visibles : Ressources (fusion des Opportunités, guides et documents), accueil « Pour toi », situation à l'inscription, « Nos mentors », groupes de mentorat, suivi de résultats « Où en es-tu ? », mesure d'impact dans l'administration. Sécurité : CORS strict, `JWT_SECRET` obligatoire, RLS.

## Avant de commencer
- [ ] La connexion fonctionne : `git ls-remote origin` répond sans erreur.
- [ ] Dans Vercel (Settings, Environment Variables, Production) : `JWT_SECRET` et `JWT_REFRESH_SECRET` existent. Sans `JWT_SECRET`, le serveur refuse désormais de signer des jetons.
- [ ] `backend/.env` est présent sur la machine qui lance les migrations.
- [ ] Tu as prévenu l'équipe : les 15 premières minutes sont une période de vérification.

## Étape 0 : sauvegarde fraîche (5 min)
```bash
gh workflow run sauvegarde.yml --repo Minka313/Monde-du-travail
gh run list --workflow=sauvegarde.yml --repo Minka313/Monde-du-travail --limit 1   # attendre « completed / success »
```
Ne continue pas sans une sauvegarde réussie. Restauration : `directives/sauvegarde_restauration.md`.

## Étape 1 : état avant, en lecture seule (2 min)
```bash
node scripts/verifier-prod.js
```
Attendu à ce stade : les 4 migrations sont signalées « non appliquées » (❌) et plusieurs tables sans RLS. **Garde la sortie** : c'est ton « avant ». Note aussi les volumes (comptes, adhérents, mentors) : ce sont tes vrais chiffres de départ.
Si le script indique « Vérification impossible » : réseau ou base en pause (projet Supabase gratuit mis en veille : réveille-le depuis le tableau de bord Supabase).

## Étape 2 : appliquer les migrations (3 min)
```bash
./scripts/migrer-prod.sh
```
Attendu : « 4 migrations applied », aucune erreur. En cas d'erreur, **arrête-toi** et ne pousse rien : le site continue de fonctionner tel quel (aucune des 4 n'est destructive).

## Étape 3 : vérifier la base, puis le site (5 min)
```bash
node scripts/verifier-prod.js    # doit afficher « ✅ Tout est conforme »
```
Points essentiels : « le rôle de l'application contourne le RLS » (✅), « RLS actif sur toutes les tables » (✅), « aucun droit résiduel pour les rôles publics » (✅).
Puis, **dans le navigateur**, le site est encore l'ancienne version : ouvre l'accueil, **connecte-toi**, ouvre une page qui lit la base (forum, formations). Si tout s'affiche normalement, le RLS n'a rien cassé. Sinon : voir « En cas de problème ».

## Étape 4 : premier push, sécurité seule (5 min)
```bash
git push origin 7f34b1f:main     # CORS strict, JWT_SECRET obligatoire, documents, migration RLS
```
Attends que Vercel termine le déploiement (environ 2 minutes, onglet Deployments), puis :
```bash
./scripts/controles-apres-deploiement.sh https://lemondedutravail.org securite
```
Doit afficher uniquement des ✅. Teste aussi **la connexion d'un administrateur** dans l'admin : si le CORS ou le secret posait problème, c'est ici que ça se voit, avant tout le reste.

## Étape 5 : second push, le reste (5 min)
```bash
git push origin main
```
Après le déploiement :
```bash
./scripts/controles-apres-deploiement.sh https://lemondedutravail.org complet
```
Doit afficher uniquement des ✅ (accueil, fusion Ressources et redirections, mentorat, accès protégés, CORS, manifeste).

## Étape 6 : vérifications à la main (10 min)
- [ ] `/ressources` : titre « Ressources », menu « Ressources » sur toutes les pages.
- [ ] Un **ancien lien** de fiche (`/opportunite?slug=…` d'un vrai e-mail d'alerte) mène à la bonne fiche.
- [ ] Inscription d'un compte de test avec « Ta situation » ; elle apparaît dans « Mon espace ».
- [ ] Accueil : section « Pour toi », choix d'une situation, rechargement.
- [ ] Un mentor remplit son profil et coche « Apparaître dans l'annuaire public » : il apparaît dans `/mentors` (l'annuaire est **vide au départ**).
- [ ] Un mentor crée un groupe, un adhérent demande à le rejoindre, le mentor accepte et planifie une séance : l'adhérent reçoit la notification et le lien de visio.
- [ ] Sur une fiche de bourse : la carte « Où en es-tu ? » enregistre une réponse.
- [ ] Administration, « Profils visiteurs » : bloc « Impact : jeunes accompagnés » (chiffres modestes au début : normal) et export CSV.
- [ ] Google Search Console : renvoyer le sitemap (les adresses ont changé : `/ressources`, `/ressource?slug=…`).
- [ ] Onglet Actions de GitHub : la CI doit être **entièrement verte** (55 suites, 509 tests, vérifiés sur une base neuve).

## Surveillance (24 à 48 h)
- Sentry : aucune nouvelle erreur récurrente.
- E-mails de la veille horaire (GitHub) : aucune alerte.
- Le premier passage horaire exécute aussi la relance « Alors, ta candidature ? » : vérifier qu'elle n'envoie rien en trop (une seule notification par jeune et par annonce).
- Relancer `node scripts/verifier-prod.js` le lendemain : relever les premiers chiffres d'impact réels.

## En cas de problème
| Symptôme | Cause probable | Action |
|---|---|---|
| Erreurs 500 partout après l'étape 2, tableaux vides | L'application n'est pas autorisée à contourner le RLS | Dans l'éditeur SQL de Supabase, désactiver le RLS le temps de comprendre : `DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', t.tablename); END LOOP; END $$;` puis me prévenir. Le site redevient comme avant. |
| Message CORS dans la console du navigateur sur le vrai site | Une origine légitime est bloquée | Ajouter dans Vercel la variable `CORS_EXTRA_ORIGINS` (adresse exacte, séparées par des virgules) puis redéployer |
| « JWT_SECRET manquant » dans les journaux Vercel | Variable absente en production | L'ajouter dans Vercel (Production), redéployer |
| Une page nouvelle est cassée | Erreur de code | Vercel, Deployments, déploiement précédent, « Promote to Production » : retour immédiat. **Aucune action sur la base** : les migrations sont additives, l'ancien code les ignore |
| Données endommagées | Rare | Restauration depuis la sauvegarde de l'étape 0 (`directives/sauvegarde_restauration.md`) |

## Points connus (non bloquants)
- **CI GitHub : verte.** Deux tests qui échouaient avant cette mise à jour ont été corrigés : `mentoring-sessions` (périmé depuis `3a1e655`, qui crée aussitôt le compte du mentor à l'acceptation : le test couvre maintenant ce comportement et le cas des mentors acceptés avant) et `avatar` (il envoyait un vrai fichier vers le stockage ; il est maintenant hermétique). Si la CI affiche malgré tout un échec, ne pas le minimiser : le noter et me l'envoyer.
- `scripts/data/opportunites/RECHERCHE_CATALOGUE_ET_SOURCES.md` n'est pas suivi par git : il n'est pas inclus.
- Aucun guide ni document n'est publié d'office : le contenu doit venir de l'équipe, avec sa source.
- Les chiffres d'impact ne comptent que les actions enregistrées sur un compte ; ils seront modestes au départ. Ne rien afficher publiquement sans validation de la Présidence.
