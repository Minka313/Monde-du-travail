-- Retire les droits des rôles publics de Supabase (anon, authenticated) sur les tables ajoutées depuis la
-- migration 20261213120000, et empêche leur attribution automatique aux futures tables.
-- Le backend (rôle propriétaire) n'est pas affecté ; le RLS reste actif sur toutes les tables.
-- Sans effet sur une base PostgreSQL ordinaire (ces rôles n'y existent pas). Idempotente.

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
    END IF;
  END LOOP;
END $$;
