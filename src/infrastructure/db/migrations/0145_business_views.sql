-- 0145_business_views.sql
-- Vues métier internes (ADR-0187 / ADR-0188).

CREATE TABLE IF NOT EXISTS business_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  title text NOT NULL,
  question text NOT NULL,
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  scope_hash text NOT NULL DEFAULT '',
  dsl_version integer NOT NULL DEFAULT 1,
  plan jsonb NOT NULL,
  test_variables jsonb NOT NULL DEFAULT '{}'::jsonb,
  compiled_sql text NOT NULL,
  plan_hash text NOT NULL,
  sql_hash text NOT NULL,
  compiler_version text NOT NULL,
  explanation jsonb,
  model_versions jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('draft', 'explanation_required', 'clarification_required', 'impossible', 'failed', 'active', 'stale', 'broken')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_executed_at timestamptz
);

CREATE INDEX IF NOT EXISTS business_views_org_updated_idx
  ON business_views (organization_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS business_views_org_status_idx
  ON business_views (organization_id, status);

CREATE TABLE IF NOT EXISTS business_view_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  business_view_id uuid NOT NULL REFERENCES business_views (id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('ok', 'empty', 'error')),
  parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  row_count integer NOT NULL DEFAULT 0,
  truncated boolean NOT NULL DEFAULT false,
  empty_result boolean NOT NULL DEFAULT false,
  duration_ms integer NOT NULL DEFAULT 0,
  error_code text,
  error_message text,
  trace_id text,
  executed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS business_view_executions_view_idx
  ON business_view_executions (organization_id, business_view_id, executed_at DESC);
