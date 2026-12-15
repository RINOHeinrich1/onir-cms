-- 0139_conversation_identification_mode.sql
-- Trace le mode d'identification ayant créé la conversation.
-- Permet à l'historique `registered` de ne montrer que les conversations
-- créées par un app_user authentifié (ADR-0178, option B).

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS identification_mode text;

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_identification_mode_check;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_identification_mode_check
  CHECK (
    identification_mode IS NULL
    OR identification_mode IN ('contact', 'anonymous', 'otp', 'internal', 'registered')
  );

CREATE INDEX IF NOT EXISTS conversations_app_user_registered_idx
  ON conversations (organization_id, link_id, app_user_id, COALESCE(last_message_at, created_at) DESC)
  WHERE identification_mode = 'registered';
