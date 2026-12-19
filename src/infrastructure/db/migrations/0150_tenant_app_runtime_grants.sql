-- 0150_tenant_app_runtime_grants.sql
-- Droits runtime du rôle onir_app (RLS continue de s'appliquer aux tables protégées).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO onir_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO onir_app;
REVOKE ALL ON TABLE schema_migrations FROM onir_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO onir_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO onir_app;
