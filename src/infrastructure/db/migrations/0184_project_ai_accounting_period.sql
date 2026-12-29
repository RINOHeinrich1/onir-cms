-- ADR-0198 UI05-D1: associer chaque tentative IA à sa période comptable
-- (token_period_started_at du budget organisation au moment de la tentative).
-- Les corrections/réconciliations historiques n'affectent que le journal de
-- cette période et ne touchent jamais les compteurs d'une nouvelle période
-- (reset manuel ou renouvellement automatique).
ALTER TABLE ai_usage_events
  ADD COLUMN IF NOT EXISTS accounting_period_started_at timestamptz;
CREATE INDEX IF NOT EXISTS ai_usage_events_period_idx
  ON ai_usage_events (organization_id, accounting_period_started_at)
  WHERE attempt_id IS NOT NULL;
COMMENT ON COLUMN ai_usage_events.accounting_period_started_at IS
  'Début de période du budget organisation (token_period_started_at) associée à la tentative ; NULL = inconnue/legacy.';
