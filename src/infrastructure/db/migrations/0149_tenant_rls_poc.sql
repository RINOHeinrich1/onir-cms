-- 0149_tenant_rls_poc.sql
-- POC RLS multi-tenant (ADR-0179) : rôle applicatif non propriétaire, fonction de contexte et RLS fail-closed sur 3 tables.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'onir_app') THEN
    CREATE ROLE onir_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO onir_app', current_database());
END $$;

GRANT USAGE ON SCHEMA public TO onir_app;

CREATE OR REPLACE FUNCTION current_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid;
$$;

GRANT EXECUTE ON FUNCTION current_org_id() TO PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON fiches TO onir_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON fiche_collectes TO onir_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON business_views TO onir_app;

ALTER TABLE fiches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_fiches ON fiches;
CREATE POLICY tenant_isolation_fiches ON fiches
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());

ALTER TABLE fiche_collectes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_fiche_collectes ON fiche_collectes;
CREATE POLICY tenant_isolation_fiche_collectes ON fiche_collectes
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());

ALTER TABLE business_views ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_business_views ON business_views;
CREATE POLICY tenant_isolation_business_views ON business_views
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
