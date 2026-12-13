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
- Les résultats finaux (admission, bourse obtenue, emploi) : ils sont recueillis séparément par le **suivi de résultats** (ci-dessous), car ils sont déclarés et non vérifiés.
- Les tests faits sans compte : invisibles ici (ils apparaissent dans les indicateurs clés, côté visiteurs).

## Utilisation dans les rapports
Citer le chiffre avec sa définition et sa date. Ne jamais afficher publiquement un chiffre que la Présidence n'a pas validé. Le CSV d'export reprend exactement les chiffres de l'écran.

## Évolutions possibles
Ajouter d'autres actions (candidature accompagnée à une bourse, atelier suivi, participation à une séance de groupe) en ajoutant une ligne dans la requête `actions` et dans `ACTIONS` : le total, la répartition et l'export suivent automatiquement.

## Suivi de résultats (déclaratif)
Sur chaque fiche de bourse, concours, admission, stage ou programme (pas les guides ni les documents), un jeune connecté répond à « Où en es-tu ? » : j'ai candidaté, j'ai été retenu·e, je n'ai pas été retenu·e, ou je ne candidate pas. Quand il a candidaté, il peut dire si le club l'a aidé (oui, un peu, non).
- **Privé** : la réponse n'est visible que de la personne ; l'administration ne voit que des chiffres agrégés et anonymes (bloc « Résultats déclarés par les jeunes »). Aucun témoignage ni commentaire n'est collecté.
- **Relance** : 3 jours après la date limite d'une annonce suivie en favori (jusqu'à 21 jours), le jeune reçoit une seule notification « Alors, ta candidature ? », via le passage horaire existant (`/api/opportunities/reminders/run`).
- **À présenter avec prudence** : chiffres déclarés, non vérifiés ; le taux de réussite ne s'affiche qu'à partir de 10 réponses ; les comptes de l'équipe sont exclus.
- API : `GET /api/me/outcomes`, `PUT` et `DELETE /api/me/outcomes/:opportunityId`. Table : `opportunity_outcomes` (migration `20261213170000_suivi_resultats`).
