-- 0117_fiche_model_default_scope.sql — permission par défaut des nouvelles fiches.

ALTER TABLE fiche_collectes
  ADD COLUMN IF NOT EXISTS default_scope_mode text NOT NULL DEFAULT 'global',
  ADD COLUMN IF NOT EXISTS default_chat_link_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

ALTER TABLE fiche_collectes
  DROP CONSTRAINT IF EXISTS fiche_collectes_default_scope_mode_check;

ALTER TABLE fiche_collectes
  ADD CONSTRAINT fiche_collectes_default_scope_mode_check
  CHECK (default_scope_mode IN ('global', 'restricted', 'none'));
