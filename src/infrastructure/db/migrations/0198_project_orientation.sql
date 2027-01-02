-- Orientation produit persistée pour la création manuelle de projets (ADR-0211).
-- NULL = projet legacy / non classé ; aucune déduction automatique depuis le template.
ALTER TABLE chat_links
  ADD COLUMN IF NOT EXISTS project_orientation text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chat_links_project_orientation_check'
  ) THEN
    ALTER TABLE chat_links
      ADD CONSTRAINT chat_links_project_orientation_check
      CHECK (
        project_orientation IS NULL
        OR project_orientation IN ('website', 'assistant', 'business-monitoring')
      );
  END IF;
END $$;

COMMENT ON COLUMN chat_links.project_orientation IS 'Orientation produit persistée (website|assistant|business-monitoring|null) — ADR-0211, intention utilisateur sans inférence.';
