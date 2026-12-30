-- ADR-0198 R2: orchestration persistante du parcours de création IA et
-- provenance serveur des ressources explicitement réutilisées.
CREATE TABLE project_creations (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  auth_session_id uuid NOT NULL,
  request text NOT NULL,
  idempotency_key text NOT NULL,
  status text NOT NULL CHECK (status IN (
    'described','needs_clarification','revision_ready','confirmed','composed',
    'plan_ready','choices_required','creating','created','failed'
  )),
  revision_id uuid,
  revision_number integer,
  revision_digest text CHECK (revision_digest IS NULL OR revision_digest ~ '^[a-f0-9]{64}$'),
  generation_hash text CHECK (generation_hash IS NULL OR generation_hash ~ '^[a-f0-9]{64}$'),
  rendering text CHECK (rendering IS NULL OR rendering IN ('template','native')),
  selected_template jsonb,
  plan_basis_hash text,
  plan_hash text,
  choices jsonb NOT NULL DEFAULT '[]'::jsonb,
  commit_idempotency_key uuid NOT NULL,
  project_id uuid,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, actor_id, idempotency_key)
);
CREATE INDEX project_creations_actor_idx
  ON project_creations (organization_id, actor_id, updated_at DESC);
ALTER TABLE project_creations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_creations;
CREATE POLICY tenant_isolation ON project_creations
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_creations FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT, UPDATE ON project_creations TO onir_app;

CREATE TABLE project_creation_reuse_provenance (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  flow_id uuid NOT NULL REFERENCES project_creations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  generation_hash text NOT NULL CHECK (generation_hash ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('model','knowledge','media')),
  resource_ref text NOT NULL,
  alias text NOT NULL,
  portable_ref text NOT NULL,
  native_id uuid NOT NULL,
  native_key text NOT NULL,
  version integer NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  intention text NOT NULL CHECK (intention = 'reuse'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, flow_id, generation_hash, kind, resource_ref)
);
CREATE INDEX project_creation_reuse_flow_idx
  ON project_creation_reuse_provenance (organization_id, flow_id, generation_hash);
ALTER TABLE project_creation_reuse_provenance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_creation_reuse_provenance;
CREATE POLICY tenant_isolation ON project_creation_reuse_provenance
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_creation_reuse_provenance FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT, UPDATE ON project_creation_reuse_provenance TO onir_app;
