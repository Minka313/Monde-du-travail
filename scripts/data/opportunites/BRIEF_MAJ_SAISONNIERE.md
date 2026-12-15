# Mission — mise à jour de la rubrique « Ressources » (bourses, concours, admissions, programmes, stages, examens)

Plateforme : « Le Monde du Travail », club d'orientation et de mentorat pour les jeunes du Sénégal (lycéens, bacheliers, étudiants), fondé en 2025 au LYNAQE de Sédhiou. Le public est sénégalais : une annonce n'est utile que si un jeune **de nationalité sénégalaise** peut y prétendre.

**Date du jour : à indiquer à chaque lancement.** Les sessions utiles sont les sessions en cours et la suivante ; une information d'une session passée n'est pas à jour.

## Règles absolues
1. **Aucune invention.** Chaque date, montant, condition, lien vient d'une page que tu as réellement ouverte et lue (site officiel de l'organisme, communiqué, portail de candidature). Si tu n'as pas pu lire la source officielle : ne change rien, range le slug dans `unverifiable` de ton rapport. Une absence de réponse d'un site ne prouve pas que le programme est fermé.
2. **Sources** : sites officiels d'abord (organisme, ministère, université, ambassade, Campus France, DAAD, etc.). Pas d'agrégateurs de bourses comme source de dates ou de conditions (ils servent seulement de piste pour trouver le site officiel). Jamais de site qui demande de l'argent pour « réserver une place ».
3. **Pas de texte recopié** : reformule en français clair, au **vouvoiement** (« Renseignez-vous… », « Préparez… » ; jamais de « tu », « ton », « ta », « tes », « toi » : décision du club du 15 décembre 2026), comme les fiches existantes (lis 2 ou 3 exemples dans `scripts/data/opportunites/`).
4. Une session annuelle **dont l'appel n'est pas encore publié** n'est jamais présentée comme ouverte : garde `recurring: true`, ne mets pas de date inventée ; précise la période habituelle (`usualPeriod`) uniquement si elle est confirmée par l'historique officiel.
5. Distingue toujours ce que l'organisme garantit (bourse complète, partielle, simple admission) : champ `funding` = `FULL` | `PARTIAL` | `NONE`.
6. **Tu n'as accès ni à la base de données, ni à git.** Tu écris uniquement les fichiers JSON demandés ci-dessous. Ne modifie aucun autre fichier du dépôt. Ne lance aucune commande qui écrit sur un service externe.
7. Respecte le périmètre de ta mission ; n'écris que dans tes propres fichiers (le code de ta mission est dans le nom des fichiers).

## Outils fournis
- Catalogue actuel de la production (lecture seule) : `un export du catalogue de production (voir la directive : `node -r ../scripts/prod-env.js ../scripts/audit-ressources.js` pour la liste, ou un export JSON de la table `opportunities`)` (slug, titre, organisme, catégorie, statut PUBLISHED/DRAFT, pays, dates, lien officiel, dernière vérification). **Consulte-le avant d'ajouter une annonce : pas de doublon.**
- Contenu complet des fiches déjà écrites : `scripts/data/opportunites/*.json`, `corrections/*.json`, `enrichissements/*.json` (le champ `slug` est la clé). Lis la fiche existante d'un slug avant de la corriger.
- Règles de saisie (zod) : `backend/src/services/opportunityFields.js` ; listes autorisées (catégories, niveaux, destinations, domaines, financement) : `backend/src/services/opportunityService.js`.
- Validation hors base de données, à lancer depuis la racine du dépôt `/home/KhadimoulBarham/Monde-du-travail` : `node scripts/valider-donnees-opportunites.js` (les erreurs de tes fichiers sont indiquées par nom de fichier ; ignore celles qui concernent les fichiers d'autres missions).
- Groupes de slugs par mission : la répartition des slugs indiquée par l'orchestrateur.

## Livrables

### 1. Mise à jour des fiches existantes (missions « vérification »)
Fichier : `scripts/data/opportunites/corrections/maj-<AAAA>-<MM>-<CODE>.json`
```json
{
  "corrections": [
    { "slug": "…", "deadline": "2027-01-15", "openingDate": "2026-11-01", "keyDates": [{"date": "2027-01-15", "label": "Date limite de candidature"}],
      "eligibility": "…", "benefits": "…", "fees": "…", "applyMode": "…", "officialUrl": "…", "sourceNote": "Source : …, consultée le <date du jour>",
      "_source": "URL(s) lue(s)", "_note": "ce qui a changé et pourquoi" }
  ],
  "verified": ["slug-confirmé-sans-changement", "…"],
  "publish": ["slug-de-brouillon-dont-la-source-officielle-est-lue-et-le-contenu-vérifié"]
}
```
- `corrections` : les champs listés **remplacent** la valeur en base (champs autorisés : title, summary, details, eligibility, benefits, documents, applyMode, contact, fees, ageLimit, openingDate, deadline, keyDates, usualPeriod, sessionLabel, officialUrl, levels, series, places, exams, funding, recurring, selectionSteps, faq, tips, resources, sourceNote, organization, location). N'inclus que les champs réellement changés ou complétés. Si tu remplaces `keyDates`, redonne la liste complète. Pour effacer une date devenue fausse (par ex. une date limite 2026 dépassée alors que la session suivante n'est pas annoncée), laisse-la en place si l'historique « prochaine session estimée » est correct ; mets `null` seulement si elle induit en erreur. `_source` et `_note` sont des champs de documentation libres (non importés).
- `verified` : fiches relues sur la source officielle **sans rien à corriger** (la date « vérifié le » sera mise à jour). Ne mets un slug ici que si tu as vraiment relu la page officielle ce jour.
- `publish` : brouillons existants dont tu as lu la source officielle et dont le contenu (conditions, dates, avantages, éligibilité des Sénégalais) est exact. Complète-les au besoin via `corrections`. Sans lien officiel lu : ne pas publier.
- Un slug ne doit apparaître qu'une fois dans `corrections`.
- Si un programme est **supprimé, suspendu, ou n'accepte plus les Sénégalais** : ne le publie pas comme ouvert ; signale-le dans le rapport (`discontinued`) avec la preuve — je déciderai de l'archivage.

### 2. Nouvelles annonces (missions « découverte »)
Fichier : `scripts/data/opportunites/nouveautes-<AAAA>-<MM>-<CODE>.json`
```json
{ "_source": "…", "defaultSourceNote": "Source officielle consultée le <date du jour>.",
  "items": [ { "slug": "kebab-case-unique", "title": "…", "organization": "…", "category": "BOURSE|CONCOURS|EXAMEN|ADMISSION|STAGE|PROGRAMME",
      "summary": "10 à 600 caractères", "details": "…", "eligibility": "…", "levels": ["…"], "destination": "SENEGAL|AFRIQUE|INTERNATIONAL",
      "country": "…", "location": "…", "domains": ["…"], "funding": "FULL|PARTIAL|NONE", "openingDate": "AAAA-MM-JJ", "deadline": "AAAA-MM-JJ",
      "keyDates": [{"date": "…", "label": "…"}], "documents": ["…"], "benefits": "…", "fees": "…", "applyMode": "…", "officialUrl": "https://…",
      "recurring": true, "usualPeriod": "…", "sessionLabel": "…", "selectionSteps": [{"title": "…", "detail": "…"}], "resources": [{"label": "…", "url": "…"}],
      "faq": [{"question": "…", "answer": "…"}], "tips": "…", "linkChecked": true } ] }
```
- `linkChecked: true` (→ publiée) **uniquement si** tu as ouvert et lu la page officielle, que le lien fonctionne, que les dates/conditions sont celles de la session en cours ou à venir et qu'un candidat sénégalais est éligible. Sinon mets `linkChecked: false` (→ brouillon) et explique dans `sourceNote` ce qui reste à vérifier.
- Vise la **qualité** : 8 à 15 nouvelles annonces solides valent mieux que 40 fiches maigres. Chaque fiche publiée doit avoir : résumé, détails, éligibilité, niveaux, destination, pays/lieu, domaines, financement, dates (ou période habituelle si l'appel n'est pas publié), lien officiel, mode de candidature, au moins 3 étapes de sélection ou conseils, 2 questions de FAQ utiles.
- Ne reprends pas une annonce déjà au catalogue (même sous un autre nom).
- Ne publie pas d'offre d'emploi classique : seulement bourses, concours/admissions, examens, stages, programmes, appels à candidatures ouverts aux jeunes.

## Rapport final (ta réponse finale à l'orchestrateur)
Court (moins de 350 mots), en français, structuré ainsi :
- fichiers écrits (chemins) et résultat de `node scripts/valider-donnees-opportunites.js` pour tes fichiers ;
- chiffres : corrigées / confirmées sans changement / brouillons à publier / nouvelles (publiées vs brouillons) ;
- **changements importants** (une ligne par slug : ce qui a changé, ex. « date limite 15 janvier 2027 », « appel clos », « frais passés à … ») ;
- `discontinued` : programmes arrêtés ou fermés aux Sénégalais, avec preuve ;
- `unverifiable` : slugs dont la source officielle n'a pas pu être lue ;
- doutes ou points à faire trancher par un humain.
