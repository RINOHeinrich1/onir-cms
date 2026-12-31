ALTER TABLE project_brief_framings
  ADD COLUMN repair_round integer NOT NULL DEFAULT 0 CHECK (repair_round BETWEEN 0 AND 16),
  ADD COLUMN attempt_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN failure_analysis jsonb;

ALTER TABLE project_spec_generations
  ADD COLUMN repair_round integer NOT NULL DEFAULT 0 CHECK (repair_round BETWEEN 0 AND 16),
  ADD COLUMN attempt_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN failure_analysis jsonb;

CREATE TABLE project_ai_repair_runs (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  phase text NOT NULL CHECK (phase IN ('framing', 'answer', 'spec')),
  dedup_key text NOT NULL CHECK (dedup_key ~ '^[a-f0-9]{64}$'),
  repair_round integer NOT NULL DEFAULT 0 CHECK (repair_round BETWEEN 0 AND 16),
  state text NOT NULL CHECK (state IN ('failed', 'completed')),
  failure_code text,
  attempts_used integer NOT NULL DEFAULT 0 CHECK (attempts_used BETWEEN 0 AND 16),
  attempt_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  failure_analysis jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, session_id, phase, dedup_key, repair_round)
);
ALTER TABLE project_ai_repair_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_ai_repair_runs;
CREATE POLICY tenant_isolation ON project_ai_repair_runs
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_ai_repair_runs FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT, UPDATE ON project_ai_repair_runs TO onir_app;
COMMENT ON TABLE project_ai_repair_runs IS
  'Analyses d''échec et tentatives des phases IA de création (réessai manuel contextualisé).';
