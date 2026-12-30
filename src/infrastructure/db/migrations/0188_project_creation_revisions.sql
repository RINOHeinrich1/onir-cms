-- ADR-0198 UI05-D3-DECISIONS-FIX: révisions autoritaires du cadrage effectif
-- (décisions structurées, références, critères, provenance, empreinte canonique).
-- Isolées par RLS tenant ; concurrence par révision attendue + unicité SQL.
CREATE TABLE project_creation_revisions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number >= 1),
  status text NOT NULL CHECK (status IN ('proposed', 'confirmed', 'superseded')),
  parent_revision_id uuid REFERENCES project_creation_revisions(id) ON DELETE RESTRICT,
  framing_request_hash text NOT NULL CHECK (framing_request_hash ~ '^[a-f0-9]{64}$'),
  request text NOT NULL,
  brief jsonb NOT NULL,
  framing jsonb NOT NULL,
  decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  resource_intents jsonb NOT NULL DEFAULT '[]'::jsonb,
  criteria jsonb NOT NULL,
  recommendations jsonb NOT NULL DEFAULT '[]'::jsonb,
  inventory_summary jsonb NOT NULL,
  ai jsonb NOT NULL,
  provenance jsonb NOT NULL,
  canonical_digest text NOT NULL CHECK (canonical_digest ~ '^[a-f0-9]{64}$'),
  source_answer_hash text CHECK (source_answer_hash IS NULL OR source_answer_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  superseded_at timestamptz,
  CHECK (status <> 'confirmed' OR confirmed_at IS NOT NULL),
  UNIQUE (organization_id, actor_id, session_id, revision_number)
);
CREATE UNIQUE INDEX project_creation_revisions_one_confirmed_uidx
  ON project_creation_revisions (organization_id, actor_id, session_id)
  WHERE status = 'confirmed';
CREATE UNIQUE INDEX project_creation_revisions_answer_uidx
  ON project_creation_revisions (organization_id, actor_id, session_id, source_answer_hash)
  WHERE source_answer_hash IS NOT NULL;
CREATE INDEX project_creation_revisions_session_idx
  ON project_creation_revisions (organization_id, actor_id, session_id, revision_number DESC);
ALTER TABLE project_creation_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_creation_revisions;
CREATE POLICY tenant_isolation ON project_creation_revisions
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_creation_revisions FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT, UPDATE ON project_creation_revisions TO onir_app;
COMMENT ON TABLE project_creation_revisions IS
  'Révisions de cadrage (proposée/confirmée/obsolète), décisions structurées et empreinte canonique ; aucun effet métier.';
