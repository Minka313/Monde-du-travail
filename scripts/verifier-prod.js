#!/usr/bin/env node
/**
 * Vérification de la base de production, en LECTURE SEULE (uniquement des SELECT).
 * Usage : node scripts/verifier-prod.js
 *
 * Les identifiants sont lus dans backend/.env et ne sont jamais affichés.
 * Contrôle : migrations appliquées, sécurité (RLS, droits des rôles publics), capacité du backend à
 * contourner le RLS, volumes, puis chiffres d'impact réels (si les migrations sont appliquées).
 */
const path = require('path');

const root = path.resolve(__dirname, '..');
require(path.join(root, 'backend/node_modules/dotenv')).config({ path: path.join(root, 'backend/.env') });
delete process.env.NODE_ENV;

const base = process.env.DATABASE_URL;
if (!base) {
  console.error('DATABASE_URL absent de backend/.env : impossible de joindre la base.');
  process.exit(1);
}
// Délais allongés : avec une connexion lente, Prisma abandonne sinon au bout de 5 s
process.env.DATABASE_URL = `${base}${base.includes('?') ? '&' : '?'}connect_timeout=60&pool_timeout=120&connection_limit=1`;

const { PrismaClient } = require(path.join(root, 'backend/node_modules/@prisma/client'));
const prisma = new PrismaClient();
const ok = (v) => (v ? '✅' : '❌');
let problems = 0;
const check = (label, good, detail = '') => {
  if (!good) problems += 1;
  console.log(`${ok(good)} ${label}${detail ? ` : ${detail}` : ''}`);
};

(async () => {
  console.log('— Migrations —');
  const migrations = await prisma.$queryRaw`SELECT migration_name AS name, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt"
    FROM _prisma_migrations ORDER BY started_at DESC LIMIT 8`;
  migrations.slice().reverse().forEach((m) => console.log(`   ${m.finishedAt && !m.rolledBackAt ? '✔' : '✖'} ${m.name}`));
  check('Aucune migration en échec', migrations.every((m) => m.finishedAt && !m.rolledBackAt));
  const expected = ['20261213120000_enable_rls_all_tables', '20261213130000_profil_membre_annuaire_mentors', '20261213150000_mentorat_collectif', '20261213170000_suivi_resultats', '20261213180000_retire_droits_publics', '20261214100000_objectifs_mentorat', '20261214200000_inscriptions_formations_interrupteur', '20261214300000_canal_ecoute', '20261214400000_alerte_sessions_formations'];
  const applied = new Set((await prisma.$queryRaw`SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL`).map((r) => r.name));
  expected.forEach((name) => check(`Migration appliquée : ${name}`, applied.has(name)));

  console.log('\n— Sécurité —');
  const [who] = await prisma.$queryRaw`SELECT current_user AS "user", (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass,
    (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super`;
  check("Le rôle de l'application contourne le RLS (indispensable)", Boolean(who.bypass || who.super), `rôle ${who.user}`);
  const tables = await prisma.$queryRaw`SELECT c.relname AS name, c.relrowsecurity AS rls, pg_get_userbyid(c.relowner) AS owner
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname NOT LIKE '\\_prisma%' ORDER BY 1`;
  const without = tables.filter((t) => !t.rls);
  check(`RLS actif sur toutes les tables (${tables.length - without.length}/${tables.length})`, without.length === 0, without.map((t) => t.name).join(', '));
  const notOwned = tables.filter((t) => t.owner !== who.user);
  check("L'application est propriétaire des tables (ou contourne le RLS)", notOwned.length === 0 || Boolean(who.bypass || who.super), notOwned.map((t) => t.name).slice(0, 5).join(', '));
  const grants = await prisma.$queryRaw`SELECT grantee, COUNT(DISTINCT table_name)::int AS n FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated') GROUP BY 1`;
  check('Aucun droit résiduel pour les rôles publics (anon, authenticated)', grants.length === 0, grants.map((g) => `${g.grantee}:${g.n}`).join(' '));

  console.log('\n— Volumes —');
  const count = async (label, sql) => {
    try { const [r] = await sql; console.log(`   ${label} : ${r.n}`); } catch (_) { console.log(`   ${label} : (indisponible)`); }
  };
  await count('Comptes actifs', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM users WHERE "isActive" = true`);
  await count('Adhérents actifs (hors comptes gratuits)', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM users WHERE "isActive" = true AND role <> 'VISITOR'`);
  await count('Mentors (rôle approuvé)', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM user_admin_roles r JOIN admin_roles a ON a.id = r."adminRoleId" WHERE a.name = 'MENTOR_EXPERT' AND r."isActive" = true AND r.status = 'APPROVED'`);
  await count('Mentors présents dans l’annuaire public', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM mentor_profiles WHERE "isPublic" = true`);
  await count('Formations publiées', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM formations WHERE status = 'PUBLISHED'`);
  await count('Ressources publiées', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM opportunities WHERE status = 'PUBLISHED'`);
  await count('Groupes de mentorat', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM mentor_groups`);
  await count('Résultats déclarés', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM opportunity_outcomes`);
  await count('Objectifs de mentorat', prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM mentorship_goals`);

  console.log('\n— Impact réel (30 derniers jours) —');
  try {
    const ImpactService = require(path.join(root, 'backend/src/services/impactService'));
    const i = await ImpactService.get(new Date(Date.now() - 30 * 86400000));
    console.log(`   Jeunes accompagnés : ${i.funnel.accompanied.total} (dont ${i.funnel.accompanied.new} nouveaux sur 30 jours)`);
    console.log(`   Part des comptes actifs : ${Math.round(i.funnel.accompaniedRate * 100)} %`);
    i.byAction.forEach((a) => console.log(`   · ${a.short} : ${a.count}`));
    console.log(`   Résultats déclarés : ${i.outcomes.applied} candidatures, ${i.outcomes.succeeded} retenues`);
  } catch (error) {
    console.log(`   (indisponible : migrations en attente ? ${String(error.message).split('\n')[0].slice(0, 100)})`);
  }

  console.log(`\n${problems ? `❌ ${problems} point(s) à corriger avant de continuer.` : '✅ Tout est conforme.'}`);
  await prisma.$disconnect();
  process.exit(problems ? 1 : 0);
})().catch(async (error) => {
  console.error(`\n❌ Vérification impossible : ${String(error.message).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 220)}`);
  console.error('   (Réseau coupé ? Base en pause ? Identifiants de backend/.env ?)');
  await prisma.$disconnect().catch(() => {});
  process.exit(2);
});
