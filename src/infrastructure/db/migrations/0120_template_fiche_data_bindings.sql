-- ADR 0161, lot 08.B1. Stockage additif des configurations publiées.
-- Aucune ligne n'est créée automatiquement ; aucune modification du runtime SQL.
CREATE TABLE IF NOT EXISTS template_fiche_data_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  template_version_id uuid NOT NULL REFERENCES visual_template_versions(id) ON DELETE CASCADE,
  contract_key text NOT NULL CHECK (contract_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  chat_link_id uuid REFERENCES chat_links(id) ON DELETE CASCADE,
  surface text CHECK (surface IN ('page', 'widget')),
  mode text NOT NULL CHECK (mode IN ('fiche_model', 'disabled')),
  model_id uuid REFERENCES fiche_collectes(id) ON DELETE NO ACTION,
  model_version integer CHECK (model_version >= 1),
  mapping jsonb,
  max_rows integer CHECK (max_rows BETWEEN 1 AND 1000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((chat_link_id IS NULL) = (surface IS NULL)),
  CHECK (
    (mode = 'disabled' AND model_id IS NULL AND model_version IS NULL AND mapping IS NULL AND max_rows IS NULL)
    OR (mode = 'fiche_model' AND model_id IS NOT NULL AND model_version IS NOT NULL
      AND mapping IS NOT NULL AND jsonb_typeof(mapping) = 'object'
      AND octet_length(mapping::text) <= 65536 AND max_rows IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS template_fiche_data_default_uidx
  ON template_fiche_data_bindings(organization_id, template_version_id, contract_key)
  WHERE chat_link_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS template_fiche_data_override_uidx
  ON template_fiche_data_bindings(organization_id, chat_link_id, surface, template_version_id, contract_key)
  WHERE chat_link_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS template_fiche_data_model_idx ON template_fiche_data_bindings(model_id);
-- Lecture de la collection racine par ID stable et ordre déterministe.
CREATE INDEX IF NOT EXISTS fiches_template_data_active_idx
  ON fiches(organization_id, fiche_collecte_id, created_at, id) WHERE archivee = false;

-- Défense en profondeur ; le service de publication C devra aussi contrôler
-- les permissions, le contrat, le mapping et la version exacte du canal.
CREATE OR REPLACE FUNCTION template_fiche_binding_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mode = 'fiche_model' AND NOT EXISTS (
    SELECT 1 FROM fiche_collectes m WHERE m.id = NEW.model_id AND m.organization_id = NEW.organization_id AND m.version = NEW.model_version
  ) THEN RAISE EXCEPTION 'modèle de fiches hors organisation ou version obsolète'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM visual_template_versions v
    JOIN organization_visual_templates o ON o.template_id = v.template_id
    WHERE v.id = NEW.template_version_id AND o.organization_id = NEW.organization_id
  ) THEN RAISE EXCEPTION 'version de template hors organisation'; END IF;
  IF NEW.chat_link_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM chat_links l JOIN chat_link_channels c ON c.link_id = l.id
    JOIN visual_template_versions v ON v.template_id = c.visual_template_id AND v.version = c.visual_template_version
    WHERE l.id = NEW.chat_link_id AND l.organization_id = NEW.organization_id
      AND c.channel = NEW.surface AND v.id = NEW.template_version_id
  ) THEN RAISE EXCEPTION 'canal de template hors périmètre'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS template_fiche_binding_guard_trg ON template_fiche_data_bindings;
CREATE TRIGGER template_fiche_binding_guard_trg BEFORE INSERT OR UPDATE ON template_fiche_data_bindings
  FOR EACH ROW EXECUTE FUNCTION template_fiche_binding_guard();
