-- Gate 1 : aligner la contrainte sur le domaine (100..2000).
ALTER TABLE chatbot_configs DROP CONSTRAINT IF EXISTS chatbot_configs_reply_max_tokens_check;
ALTER TABLE chatbot_configs ADD CONSTRAINT chatbot_configs_reply_max_tokens_check
  CHECK (reply_max_tokens IS NULL OR (reply_max_tokens BETWEEN 100 AND 2000)) NOT VALID;
