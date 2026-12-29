-- ADR-0198 UI05-C3-D1 hardening: dedicated idempotency journal for confirmed
-- project final plans. Historical V1 import journal 0133 is not changed.
-- No raw bundle, secret, receipt or project business payload is stored here.
-- No FK to projects/sessions/actors: deleting a project or revoking a session
-- must not erase the idempotency history. Only whole-tenant deletion cascades.
CREATE TABLE project_final_plan_commits (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  session_id uuid NOT NULL,
  route text NOT NULL CHECK (route IN ('bundle_import', 'ai_creation')),
  request_mac text NOT NULL CHECK (request_mac ~ '^[a-f0-9]{64}$'),
  plan_hash text NOT NULL CHECK (plan_hash ~ '^sha256:[a-f0-9]{64}$'),
  project_id uuid NOT NULL,
  required_actions text[] NOT NULL CHECK (cardinality(required_actions) BETWEEN 1 AND 64),
  result jsonb NOT NULL CHECK (
    jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 262144
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, idempotency_key),
  UNIQUE (organization_id, plan_hash)
);
COMMENT ON TABLE project_final_plan_commits IS
  'Journal idempotent dédié des plans finaux de projet confirmés; aucune donnée brute, aucun secret ni reçu.';

ALTER TABLE project_final_plan_commits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_final_plan_commits;
CREATE POLICY tenant_isolation ON project_final_plan_commits
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());

REVOKE ALL ON project_final_plan_commits FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT ON project_final_plan_commits TO onir_app;
