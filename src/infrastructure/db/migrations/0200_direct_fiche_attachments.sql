-- Pièces jointes de collecte directe de fiches sans conversation (ADR-0212).
ALTER TABLE conversation_attachments
  ALTER COLUMN conversation_id DROP NOT NULL;

ALTER TABLE conversation_attachments
  ADD COLUMN IF NOT EXISTS chat_link_id uuid REFERENCES chat_links(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'conversation_attachments_scope_check'
  ) THEN
    ALTER TABLE conversation_attachments
      ADD CONSTRAINT conversation_attachments_scope_check
      CHECK (conversation_id IS NOT NULL OR chat_link_id IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS conversation_attachments_chat_link_idx
  ON conversation_attachments (chat_link_id);
CREATE INDEX IF NOT EXISTS conversation_attachments_link_field_idx
  ON conversation_attachments (chat_link_id, field_name);
