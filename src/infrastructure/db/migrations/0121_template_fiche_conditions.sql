-- ADR 0164, lot 08.E. Conditions déclaratives racine, évaluées en JSONB.
ALTER TABLE template_fiche_data_bindings
  ADD COLUMN IF NOT EXISTS conditions jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE template_fiche_data_bindings
  DROP CONSTRAINT IF EXISTS template_fiche_data_conditions_shape;
ALTER TABLE template_fiche_data_bindings
  ADD CONSTRAINT template_fiche_data_conditions_shape
  CHECK (jsonb_typeof(conditions) = 'array' AND octet_length(conditions::text) <= 16384);
