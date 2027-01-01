-- ADR-0198 UI05 mission C : état de travail privé récupérable et corrélation
-- des tentatives (F3/F5/F8). Migration additive uniquement : aucune réécriture
-- des lignes historiques, aucun brouillon brut en télémétrie.
ALTER TABLE project_spec_generations
  ADD COLUMN IF NOT EXISTS working_state jsonb,
  ADD COLUMN IF NOT EXISTS workspace_version smallint NOT NULL DEFAULT 1
    CHECK (workspace_version >= 1),
  ADD COLUMN IF NOT EXISTS last_activity_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS owner_execution_id uuid,
  ADD COLUMN IF NOT EXISTS attempt_turn integer NOT NULL DEFAULT 0
    CHECK (attempt_turn >= 0),
  ADD COLUMN IF NOT EXISTS previous_result jsonb;

ALTER TABLE project_spec_generations
  DROP CONSTRAINT IF EXISTS project_spec_generations_working_state_check,
  ADD CONSTRAINT project_spec_generations_working_state_check CHECK (
    working_state IS NULL OR (
      jsonb_typeof(working_state) = 'object'
      AND octet_length(working_state::text) <= 524288
    )
  );

ALTER TABLE project_ai_repair_runs
  DROP CONSTRAINT IF EXISTS project_ai_repair_runs_state_check,
  ADD CONSTRAINT project_ai_repair_runs_state_check
    CHECK (state IN ('failed', 'completed', 'running')),
  ADD COLUMN IF NOT EXISTS execution_id uuid,
  ADD COLUMN IF NOT EXISTS attempt_turn integer NOT NULL DEFAULT 0 CHECK (attempt_turn >= 0),
  ADD COLUMN IF NOT EXISTS attempt_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS selection jsonb,
  ADD COLUMN IF NOT EXISTS revision jsonb;

ALTER TABLE project_creation_journal_events
  ADD COLUMN IF NOT EXISTS run_id uuid,
  ADD COLUMN IF NOT EXISTS attempt_id uuid,
  ADD COLUMN IF NOT EXISTS occurred_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS project_creation_journal_events_run_seq_uidx
  ON project_creation_journal_events (organization_id, flow_id, run_id, seq);

COMMENT ON COLUMN project_spec_generations.working_state IS
  'Candidat de travail privé borné (récupération), jamais exporté brut ; supprimé à la finalisation valide.';
COMMENT ON COLUMN project_spec_generations.previous_result IS
  'Résultat bloqué précédent conservé lors d''une reprise explicite non exécutable.';
COMMENT ON COLUMN project_creation_journal_events.occurred_at IS
  'Horodatage de la trace à l''émission, distinct de created_at PostgreSQL.';
