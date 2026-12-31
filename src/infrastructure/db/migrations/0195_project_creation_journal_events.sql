CREATE TABLE project_creation_journal_events (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  flow_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  phase text NOT NULL,
  stage text NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),
  tone text,
  rule text,
  attempt integer CHECK (attempt IS NULL OR attempt >= 0),
  attempt_limit integer CHECK (attempt_limit IS NULL OR attempt_limit >= 0),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  tokens integer CHECK (tokens IS NULL OR tokens >= 0),
  quality text,
  metrics jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_creation_journal_events_flow_idx
  ON project_creation_journal_events (organization_id, flow_id, id);
ALTER TABLE project_creation_journal_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_creation_journal_events;
CREATE POLICY tenant_isolation ON project_creation_journal_events
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_creation_journal_events FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT ON project_creation_journal_events TO onir_app;
GRANT USAGE, SELECT ON SEQUENCE project_creation_journal_events_id_seq TO onir_app;
