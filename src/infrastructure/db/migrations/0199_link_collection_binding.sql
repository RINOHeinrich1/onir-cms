-- Liaison explicite de collecte directe de fiches depuis un template (ADR-0212).
-- NULL = pas de binding direct ; la configuration de collecte IA historique reste inchangée.
ALTER TABLE chat_links
  ADD COLUMN IF NOT EXISTS collection_binding jsonb;

COMMENT ON COLUMN chat_links.collection_binding IS 'Binding de collecte directe de fiches (modèles/champs/propriété) — ADR-0212 ; indépendant de ai_enabled.';
