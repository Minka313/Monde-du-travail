# Mesure d'impact : combien de jeunes avons-nous réellement aidés ?

Écran : administration, onglet « Profils visiteurs », bloc « Impact : jeunes accompagnés » (API `GET /api/analytics/impact?days=30`, export CSV intégré). Code : `backend/src/services/impactService.js`.

## Trois niveaux, à ne jamais confondre
| Niveau | Définition |
|---|---|
| Visiteurs | Personnes venues sur le site (profils visiteurs anonymes actifs sur la période) |
| Inscrits | Comptes actifs (adhérents et comptes gratuits) |
| **Accompagnés** | Personnes qui ont bénéficié d'**au moins une** action concrète du club (ci-dessous) |

## Qui est « accompagné » ?
Une personne qui a, au choix :
1. enregistré un test d'orientation (RIASEC) sur son compte ;
2. une inscription **confirmée** à une formation (une simple demande ne compte pas) ;
3. un mentorat individuel : binôme actif, ou au moins une séance réalisée ;
4. un statut de membre **actif** d'un groupe de mentorat (une demande en attente ne compte pas).

Règles : chaque personne n'est comptée **qu'une fois**, même avec plusieurs actions. Sont exclus : comptes désactivés, administrateurs, mentors (on mesure les jeunes, pas ceux qui les accompagnent). La « date d'accompagnement » est la date de la première action.

## Ce que ça ne mesure pas (volontairement)
- Les visites, pages vues, fiches consultées : utiles, mais ne prouvent pas qu'un jeune a été aidé.
- Les résultats finaux (admission, bourse obtenue, emploi) : ils demanderont un suivi déclaratif auprès des jeunes (à concevoir, voir le cahier des charges).
- Les tests faits sans compte : invisibles ici (ils apparaissent dans les indicateurs clés, côté visiteurs).

## Utilisation dans les rapports
Citer le chiffre avec sa définition et sa date. Ne jamais afficher publiquement un chiffre que la Présidence n'a pas validé. Le CSV d'export reprend exactement les chiffres de l'écran.

## Évolutions possibles
Ajouter d'autres actions (candidature accompagnée à une bourse, atelier suivi, participation à une séance de groupe) en ajoutant une ligne dans la requête `actions` et dans `ACTIONS` : le total, la répartition et l'export suivent automatiquement.
