-- 0152_platform_admin_role.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'onir_platform_admin') THEN
    CREATE ROLE onir_platform_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
  ELSE
    ALTER ROLE onir_platform_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
  END IF;
END $$;
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO onir_platform_admin', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO onir_platform_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO onir_platform_admin;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO onir_platform_admin;
REVOKE ALL ON TABLE schema_migrations FROM onir_platform_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO onir_platform_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO onir_platform_admin;
