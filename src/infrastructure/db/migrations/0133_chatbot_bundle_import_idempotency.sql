-- ADR 0175 B04.C: migration 0133 approved by maintainer; no webhook schema changes.
-- Aucune donnee brute, aucun secret, aucun plan persiste.
CREATE TABLE chatbot_bundle_import_results (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  request_mac text NOT NULL CHECK (request_mac ~ '^[a-f0-9]{64}$'),
  plan_hash text NOT NULL CHECK (plan_hash ~ '^[a-f0-9]{64}$'),
  chat_link_id uuid NOT NULL,
  required_actions text[] NOT NULL CHECK (cardinality(required_actions) BETWEEN 1 AND 64),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 262144),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, idempotency_key)
);
-- No FK to link or actor: deletion must not silently permit recreation by retry.
-- The organization FK allows removal on deletion of the entire tenant.
-- Store only allowlisted result IDs, counts, actions and diagnostic codes.
ALTER TABLE chatbot_bundle_audit DROP CONSTRAINT chatbot_bundle_audit_operation_check;
ALTER TABLE chatbot_bundle_audit ADD CONSTRAINT chatbot_bundle_audit_operation_check
  CHECK (operation IN ('export', 'preview', 'import'));
ALTER TABLE chatbot_bundle_audit DROP CONSTRAINT chatbot_bundle_audit_outcome_check;
ALTER TABLE chatbot_bundle_audit ADD CONSTRAINT chatbot_bundle_audit_outcome_check
  CHECK (outcome IN ('prepared', 'denied', 'failed', 'committed', 'replayed'));
