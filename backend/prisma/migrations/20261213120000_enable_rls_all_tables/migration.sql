-- Sécurité par défaut : active le Row Level Security (RLS) sur TOUTES les tables du schéma public.
--
-- Pourquoi : l'API publique de Supabase (PostgREST, clé « anon ») peut lire et écrire les tables
-- exposées qui n'ont pas de RLS. Notre application passe uniquement par le backend Express/Prisma,
-- qui se connecte avec le rôle propriétaire (il contourne le RLS) : il n'est donc pas affecté.
-- Sans aucune politique, le RLS refuse tout accès aux rôles « anon » et « authenticated ».
--
-- Additive et idempotente : relancer cette migration ne change rien de plus.
-- Aucune donnée n'est modifiée ni supprimée.

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')            -- tables ordinaires et partitionnées
      AND c.relname NOT LIKE '\_prisma%'     -- table interne de Prisma
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.name);
  END LOOP;
END $$;

-- Retire aussi les droits des rôles publics de Supabase, s'ils existent
-- (sur une base PostgreSQL ordinaire, comme en test, ces rôles n'existent pas : on ignore).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
  END IF;
END $$;
