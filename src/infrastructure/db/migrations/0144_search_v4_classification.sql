-- 0144_search_v4_classification.sql
-- Search V4 : champ classe dynamique mono-valué sur les fiches (ADR-0186).

CREATE TABLE IF NOT EXISTS classification_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  canonical_key text NOT NULL,
  label text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'merged', 'deprecated')),
  merged_into_id uuid REFERENCES classification_classes (id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT classification_classes_canonical_check CHECK (canonical_key <> ''),
  CONSTRAINT classification_classes_label_check CHECK (label <> '' AND char_length(label) <= 120),
  CONSTRAINT classification_classes_org_canonical_unique UNIQUE (organization_id, canonical_key)
);

CREATE INDEX IF NOT EXISTS classification_classes_org_status_idx
  ON classification_classes (organization_id, status, canonical_key);

ALTER TABLE fiches
  ADD COLUMN IF NOT EXISTS classe_id uuid REFERENCES classification_classes (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS fiches_org_classe_idx
  ON fiches (organization_id, classe_id);

CREATE TABLE IF NOT EXISTS fiche_classification_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  fiche_id uuid NOT NULL REFERENCES fiches (id) ON DELETE CASCADE,
  old_class_id uuid REFERENCES classification_classes (id) ON DELETE SET NULL,
  new_class_id uuid REFERENCES classification_classes (id) ON DELETE SET NULL,
  method text NOT NULL DEFAULT 'ai' CHECK (method IN ('ai', 'user', 'rule')),
  confidence double precision,
  fiche_revision text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS fiche_classification_audit_fiche_idx
  ON fiche_classification_audit (organization_id, fiche_id, created_at DESC);
