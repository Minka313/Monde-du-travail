# Audit sécurité — Phase 1 (décembre 2026)

Statut : **partiel**. Basé sur la lecture du code et de l'historique git. L'état réel de la base de production (RLS, droits `anon`) n'a pas encore été vérifié.

## Points solides
- Aucun secret dans git ni dans son historique ; `.env` ignoré ; seul `backend/.env.example` est suivi.
- Le frontend n'appelle jamais Supabase directement : tout passe par l'API Express.
- Cookies de session `httpOnly`, `secure` en production, `sameSite: strict`.
- Helmet actif, limite globale de 500 requêtes / 15 min, limiteurs dédiés (connexion, inscription, mot de passe oublié).
- Validation Zod des entrées, tailles de corps limitées par route, 2FA disponible, journal d'audit, RBAC.
- Sauvegardes chiffrées hebdomadaires, veille horaire, mode maintenance, Sentry.

## Points à corriger (priorité décroissante)
1. **RLS à vérifier en production (élevée).** Seules `opportunities`, `notifications`, `notification_reads` et `push_subscriptions` l'activent dans les migrations, sur 55 tables. Si l'API publique Supabase (PostgREST) est exposée avec la clé `anon`, les tables sans RLS sont lisibles par n'importe qui. À contrôler, puis activer le RLS sans politique sur toutes les tables (le backend Prisma, propriétaire, n'est pas affecté).
2. **CORS trop large (moyenne).** `app.js` accepte toute origine `*.vercel.app` avec `credentials: true`. N'importe qui peut déployer un site sur vercel.app. À restreindre aux domaines du projet.
3. **Secret JWT de repli (moyenne).** `authService.js` utilise `'jwt_secret_dev'` si `JWT_SECRET` est absent, et rien ne fait échouer le démarrage en production dans ce cas. À rendre obligatoire.
4. **Jetons dans localStorage (moyenne).** `accessToken` et `adminAccessToken` y sont stockés en plus des cookies : une faille XSS permettrait de les voler. À terme, s'appuyer sur les cookies seuls.
5. **Limite de requêtes unique (basse).** 500 requêtes / 15 min par IP peut pénaliser les réseaux partagés (écoles, cybercafés) ; à surveiller.

## À vérifier avec accès à la base (lecture seule)
- RLS réel par table, droits des rôles `anon` / `authenticated`.
- Volumes : membres, mentors, formations, ressources.
- Test de restauration d'une sauvegarde sur une copie.
