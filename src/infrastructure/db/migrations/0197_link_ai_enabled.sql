-- Réglage backoffice d'activation IA par projet/lien (ADR-0210).
-- Les lignes existantes restent compatibles (true) ; la création manuelle d'un site persiste false.
ALTER TABLE chat_links
  ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN chat_links.ai_enabled IS 'Activation des fonctionnalités IA du lien (ADR-0210) ; false = aucune IA runtime, true = IA autorisée sous réserve des contrats du template.';
