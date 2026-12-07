-- Gate 1 : le budget de réponse était présent dans le domaine mais absent de la persistance.
ALTER TABLE chatbot_configs ADD COLUMN IF NOT EXISTS reply_max_tokens integer;
ALTER TABLE chatbot_configs ADD CONSTRAINT chatbot_configs_reply_max_tokens_check
  CHECK (reply_max_tokens IS NULL OR (reply_max_tokens BETWEEN 100 AND 2000)) NOT VALID;
