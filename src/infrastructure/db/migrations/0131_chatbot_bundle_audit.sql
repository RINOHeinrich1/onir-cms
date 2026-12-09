-- ADR 0175. No business data, selections, prompts, secrets or URLs.
-- Keep actor/link identifiers for audit even after deletion. No foreign keys
-- that would cascade-delete history or prevent an audit of a concurrent revoke.
CREATE TABLE chatbot_bundle_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  chat_link_id uuid,
  correlation_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation = 'export'),
  outcome text NOT NULL CHECK (outcome IN ('prepared', 'denied', 'failed')),
  http_status integer NOT NULL CHECK (http_status BETWEEN 200 AND 599),
  include_records boolean NOT NULL,
  include_assets boolean NOT NULL,
  include_record_assets boolean NOT NULL,
  include_ai_preference boolean NOT NULL,
  include_webhooks boolean NOT NULL,
  record_count integer NOT NULL CHECK (record_count BETWEEN 0 AND 500),
  asset_count integer NOT NULL CHECK (asset_count BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chatbot_bundle_audit_org_created_idx
  ON chatbot_bundle_audit (organization_id, created_at DESC);
CREATE INDEX chatbot_bundle_audit_correlation_idx
  ON chatbot_bundle_audit (correlation_id);
