-- 0146_fiche_field_defaults.sql
CREATE TABLE IF NOT EXISTS fiche_field_counters (
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  fiche_collecte_id uuid NOT NULL REFERENCES fiche_collectes (id) ON DELETE CASCADE,
  field_name text NOT NULL,
  next_value bigint NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, fiche_collecte_id, field_name)
);

CREATE TABLE IF NOT EXISTS fiche_field_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  fiche_id uuid NOT NULL REFERENCES fiches (id) ON DELETE CASCADE,
  field_name text NOT NULL,
  policy_kind text NOT NULL,
  policy_value jsonb,
  method text NOT NULL DEFAULT 'system',
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiche_field_audit_fiche_idx
  ON fiche_field_audit (organization_id, fiche_id, applied_at DESC);
