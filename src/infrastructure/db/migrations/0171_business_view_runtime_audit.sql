-- 0171_business_view_runtime_audit.sql
CREATE TABLE IF NOT EXISTS runtime_business_view_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  attachment_id uuid NULL,
  business_view_id uuid NULL,
  chat_link_id uuid NULL,
  surface text NULL,
  contract_version integer NULL,
  contract_hash text NULL,
  event_type text NOT NULL CHECK (event_type IN ('executed','denied')),
  error_code text NULL,
  parameters_masked jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_count integer NULL,
  truncated boolean NULL,
  duration_ms integer NULL,
  trace_id text NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS runtime_bv_audits_org_created_idx ON runtime_business_view_audits (organization_id, created_at DESC);
ALTER TABLE runtime_business_view_audits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_runtime_bv_audits ON runtime_business_view_audits;
CREATE POLICY tenant_isolation_runtime_bv_audits ON runtime_business_view_audits
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());
GRANT SELECT, INSERT ON runtime_business_view_audits TO onir_app;
