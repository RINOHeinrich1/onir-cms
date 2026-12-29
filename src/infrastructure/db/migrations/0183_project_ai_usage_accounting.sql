-- ADR-0198 UI05-D1: corrélation serveur et comptabilisation fiable des
-- tentatives IA de composition de projet. Le journal reste unique :
-- ai_usage_events + organization_ai_budgets + organization_ai_allocations.
-- Aucun second registre comptable n'est créé. Les lignes historiques gardent
-- les valeurs par défaut (measured/recorded) et restent inchangées.
ALTER TABLE ai_usage_events
  ADD COLUMN IF NOT EXISTS attempt_id uuid,
  ADD COLUMN IF NOT EXISTS attempt_number integer,
  ADD COLUMN IF NOT EXISTS actor_id uuid,
  ADD COLUMN IF NOT EXISTS session_id uuid,
  ADD COLUMN IF NOT EXISTS phase text,
  ADD COLUMN IF NOT EXISTS usage_quality text NOT NULL DEFAULT 'measured',
  ADD COLUMN IF NOT EXISTS accounting_state text NOT NULL DEFAULT 'recorded',
  ADD COLUMN IF NOT EXISTS accounting_reason text,
  ADD COLUMN IF NOT EXISTS finalized_at timestamptz,
  ADD COLUMN IF NOT EXISTS reconciled_at timestamptz;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage_events'::regclass
       AND conname = 'ai_usage_events_usage_quality_check'
  ) THEN
    ALTER TABLE ai_usage_events
      ADD CONSTRAINT ai_usage_events_usage_quality_check
      CHECK (usage_quality IN ('measured', 'estimated', 'unknown'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage_events'::regclass
       AND conname = 'ai_usage_events_accounting_state_check'
  ) THEN
    ALTER TABLE ai_usage_events
      ADD CONSTRAINT ai_usage_events_accounting_state_check
      CHECK (accounting_state IN ('uncertain', 'recorded', 'reconciled'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage_events'::regclass
       AND conname = 'ai_usage_events_attempt_shape_check'
  ) THEN
    ALTER TABLE ai_usage_events
      ADD CONSTRAINT ai_usage_events_attempt_shape_check
      CHECK (
        attempt_id IS NULL
        OR (
          attempt_number IS NOT NULL AND attempt_number >= 1
          AND actor_id IS NOT NULL AND session_id IS NOT NULL
          AND phase IS NOT NULL AND btrim(phase) <> ''
        )
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage_events'::regclass
       AND conname = 'ai_usage_events_unknown_zero_check'
  ) THEN
    ALTER TABLE ai_usage_events
      ADD CONSTRAINT ai_usage_events_unknown_zero_check
      CHECK (
        usage_quality <> 'unknown'
        OR (prompt_tokens = 0 AND completion_tokens = 0 AND total_tokens = 0)
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage_events'::regclass
       AND conname = 'ai_usage_events_accounting_reason_check'
  ) THEN
    ALTER TABLE ai_usage_events
      ADD CONSTRAINT ai_usage_events_accounting_reason_check
      CHECK (
        accounting_reason IS NULL
        OR (length(accounting_reason) BETWEEN 1 AND 80 AND accounting_reason ~ '^[a-z0-9_.:-]+$')
      );
  END IF;
END
$migration$;

CREATE UNIQUE INDEX IF NOT EXISTS ai_usage_events_attempt_uidx
  ON ai_usage_events (attempt_id)
  WHERE attempt_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ai_usage_events_attempt_number_uidx
  ON ai_usage_events (organization_id, session_id, phase, attempt_number)
  WHERE attempt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_usage_events_session_phase_idx
  ON ai_usage_events (organization_id, session_id, phase, created_at)
  WHERE attempt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_usage_events_uncertain_idx
  ON ai_usage_events (organization_id, created_at)
  WHERE accounting_state = 'uncertain';

COMMENT ON COLUMN ai_usage_events.attempt_id IS
  'Identifiant serveur idempotent d''une tentative IA (UUID) ; unique global.';
COMMENT ON COLUMN ai_usage_events.session_id IS
  'Session de composition (corrélation serveur, jamais fournie par le client).';
COMMENT ON COLUMN ai_usage_events.actor_id IS
  'Acteur serveur de la tentative (organisation/acteur/session/phase/tentative).';
COMMENT ON COLUMN ai_usage_events.phase IS
  'Phase métier de composition (ex. project_creation.brief).';
COMMENT ON COLUMN ai_usage_events.usage_quality IS
  'measured = totaux fournisseur ; estimated = estimation locale ; unknown = consommation incertaine.';
COMMENT ON COLUMN ai_usage_events.accounting_state IS
  'uncertain = consommation non résolue (aucun débit) ; recorded = comptabilisée ; reconciled = réconciliée.';
COMMENT ON COLUMN ai_usage_events.accounting_reason IS
  'Code court expurgé (timeout, invalid_json, accounting_failed…), jamais de prompt/secret/contenu.';
