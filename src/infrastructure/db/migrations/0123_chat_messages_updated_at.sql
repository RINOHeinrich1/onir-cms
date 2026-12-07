-- Gate 0 : le polling doit détecter les messages modifiés après enrichissement.
ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;
UPDATE chat_messages SET updated_at = created_at WHERE updated_at IS NULL;
ALTER TABLE chat_messages ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE chat_messages ALTER COLUMN updated_at SET NOT NULL;
CREATE INDEX IF NOT EXISTS chat_messages_updated_after_idx
  ON chat_messages(conversation_id, updated_at, id);
