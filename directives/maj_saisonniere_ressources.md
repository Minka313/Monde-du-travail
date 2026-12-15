# Mise à jour saisonnière des Ressources

Les ressources vieillissent vite : dates limites, frais, pays éligibles, appels clos. Cette procédure a été rodée le 14 décembre 2026 (102 fiches corrigées, 22 confirmées, 39 nouvelles annonces).

## Quand
- **Mi-août à début septembre** : rentrée, concours nationaux, bourses de l'année universitaire suivante.
- **Mi-décembre à début janvier** : admissions et aides pour l'entrée de l'année suivante (dates limites de janvier).
- **Dès que l'alerte hebdomadaire tombe** : le lundi, la Présidence reçoit une notification si des fiches n'ont pas été vérifiées depuis plus de 60 jours (`OpportunityFreshnessService`).
- Avant chaque saison, lancer l'audit (lecture seule) : depuis `backend/`, `node -r ../scripts/prod-env.js ../scripts/audit-ressources.js` (échéances sous 21 jours, dates dépassées, vérifications anciennes, brouillons).

## Procédure
1. **Répartir par domaine** (un agent par groupe, en parallèle) : concours et admissions du Sénégal (2 groupes), Europe (2), Asie et Moyen-Orient, Amériques, Afrique et organisations internationales, et 3 missions « découverte » (Sénégal et examens ; Europe, Amériques, Océanie ; Asie, Afrique, fondations) pour élargir le catalogue.
2. Donner à chaque agent `scripts/data/opportunites/BRIEF_MAJ_SAISONNIERE.md`, sa liste de slugs et la date du jour. Les agents n'ont accès ni à la base ni à git : ils écrivent seulement `corrections/maj-AAAA-MM-<CODE>.json` et `nouveautes-AAAA-MM-<CODE>.json`.
3. **Valider** : `node scripts/valider-donnees-opportunites.js` (aucun accès à la base).
4. **Relire avant d'importer** : dates modifiées, liens, fiches à publier. Garder en brouillon toute fiche dont la source officielle n'a pas été lue directement (un résumé de moteur de recherche ou une copie sur un site tiers ne suffit pas).
5. **Essai à blanc** : depuis `backend/`, `node -r ../scripts/prod-env.js src/scripts/import-opportunities.js --dry` puis `--correct --dry`.
6. **Sauvegarder** la table `opportunities` (export JSON), puis `./scripts/importer-opportunites-prod.sh`.
7. Commit et push des fichiers de données, puis contrôle : `./scripts/controles-apres-deploiement.sh https://lemondedutravail.org complet`.

## Formats particuliers des fichiers de corrections
- `corrections` : remplace les champs listés (y compris `domains`, `country`, `destination`).
- `verified: [slugs]` : annonces relues sur la source officielle sans rien à corriger (seule la date de vérification change).
- `publish: [slugs]` : brouillons dont la source officielle est lue et le contenu vérifié ; le lien officiel est obligatoire.

## Limites connues
- Plusieurs sites sénégalais (écoles, ministères, armée) sont lents ou en erreur de certificat : les agents ne contournent pas la sécurité. Les fiches concernées sont à revérifier à la main depuis un navigateur.
- Un site officiel qui sert du contenu étranger (piratage) est retiré de la fiche et signalé à l'organisme.
