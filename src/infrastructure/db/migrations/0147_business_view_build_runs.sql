-- 0147_business_view_build_runs.sql
CREATE TABLE IF NOT EXISTS business_view_build_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  created_by uuid,
  question text NOT NULL,
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  max_attempts integer NOT NULL DEFAULT 3,
  status text NOT NULL DEFAULT 'failed',
  attempts jsonb NOT NULL DEFAULT '[]'::jsonb,
  failure_analysis jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS business_view_build_runs_org_idx
  ON business_view_build_runs (organization_id, created_at DESC);
