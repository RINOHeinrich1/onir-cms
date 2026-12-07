-- Gate 0 : idempotence de création du message utilisateur et de sa réponse.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS client_message_id uuid;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply_to_message_id uuid REFERENCES chat_messages(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_client_message_uidx
  ON chat_messages(conversation_id, client_message_id)
  WHERE client_message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_reply_to_uidx
  ON chat_messages(reply_to_message_id)
  WHERE reply_to_message_id IS NOT NULL;
