-- ADR-0198 UI05-D2 finalisation: réservation durable par contexte avant appel
-- IA (course find → appel → save interdite). Aucun second registre comptable :
-- les identités/résultats de tentatives restent dans ai_usage_events (D1).
ALTER TABLE project_brief_framings
  ALTER COLUMN result DROP NOT NULL;
ALTER TABLE project_brief_framings
  ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS attempts_used integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attempt_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS failure_code text;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'project_brief_framings'::regclass
       AND conname = 'project_brief_framings_state_check'
  ) THEN
    ALTER TABLE project_brief_framings
      ADD CONSTRAINT project_brief_framings_state_check
      CHECK (state IN ('reserved', 'completed', 'failed'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'project_brief_framings'::regclass
       AND conname = 'project_brief_framings_attempts_check'
  ) THEN
    ALTER TABLE project_brief_framings
      ADD CONSTRAINT project_brief_framings_attempts_check
      CHECK (
        attempts_used >= 0
        AND attempts_used <= 16
        AND cardinality(attempt_ids) = attempts_used
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'project_brief_framings'::regclass
       AND conname = 'project_brief_framings_failure_check'
  ) THEN
    ALTER TABLE project_brief_framings
      ADD CONSTRAINT project_brief_framings_failure_check
      CHECK (
        failure_code IS NULL
        OR (length(failure_code) BETWEEN 1 AND 80 AND failure_code ~ '^[a-z0-9_.:-]+$')
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'project_brief_framings'::regclass
       AND conname = 'project_brief_framings_result_state_check'
  ) THEN
    ALTER TABLE project_brief_framings
      ADD CONSTRAINT project_brief_framings_result_state_check
      CHECK (
        (state = 'completed' AND result IS NOT NULL)
        OR (state <> 'completed' AND result IS NULL)
      );
  END IF;
END
$migration$;

GRANT UPDATE ON project_brief_framings TO onir_app;
COMMENT ON COLUMN project_brief_framings.state IS
  'reserved = exécution réservée avant IA (aucun doublon concurrent) ; completed = résultat canonique ; failed = échec canonique sans réémission.';
COMMENT ON COLUMN project_brief_framings.attempt_ids IS
  'Identités D1 déterministes des tentatives de cette exécution (aucun second registre).';
