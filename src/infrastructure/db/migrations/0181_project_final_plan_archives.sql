-- ADR-0198 UI05-C3-D3: dedicated physical operation journal for confirmed
-- project final plans. Kept separate from the V1 bundle journal (0135) and from
-- the PostgreSQL commit journal (0180). No bundle, secret, receipt or bytes here.
CREATE TABLE project_final_plan_archive_operations (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  route text NOT NULL CHECK (route IN ('bundle_import', 'ai_creation')),
  idempotency_key uuid NOT NULL,
  request_mac text NOT NULL CHECK (request_mac ~ '^[a-f0-9]{64}$'),
  archive_digest text NOT NULL CHECK (archive_digest ~ '^[a-f0-9]{64}$'),
  plan_hash text NOT NULL CHECK (plan_hash ~ '^sha256:[0-9a-f]{64}$'),
  project_id uuid NOT NULL,
  storage_location_id text NOT NULL CHECK (storage_location_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  state text NOT NULL DEFAULT 'prepared' CHECK (state IN
    ('prepared', 'commit_pending', 'committed', 'cleanup_pending', 'cleaned')),
  epoch bigint NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  lease_owner uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL)),
  UNIQUE (organization_id, actor_id, idempotency_key),
  UNIQUE (id, organization_id)
);
CREATE INDEX project_final_plan_archive_recovery_idx
  ON project_final_plan_archive_operations (state, updated_at)
  WHERE state NOT IN ('committed', 'cleaned');

CREATE TABLE project_final_plan_archive_objects (
  operation_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 1199),
  storage_key text NOT NULL UNIQUE,
  namespace text NOT NULL CHECK (namespace IN ('media', 'fiche-resource')),
  mime text NOT NULL CHECK (length(mime) BETWEEN 1 AND 150),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'planned' CHECK (state IN
    ('planned', 'attempted', 'verified', 'absent')),
  precheck_absent boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation_id, ordinal),
  FOREIGN KEY (operation_id, organization_id)
    REFERENCES project_final_plan_archive_operations(id, organization_id) ON DELETE RESTRICT,
  CHECK (storage_key LIKE 'orgs/' || organization_id::text || '/%'),
  CHECK (storage_key ~ '^orgs/[0-9a-f-]{36}/(fiche-resources/)?[0-9a-f-]{36}\.[a-z0-9]+(-[a-z0-9]{1,16})?$'),
  CHECK ((namespace = 'fiche-resource') = (storage_key LIKE '%/fiche-resources/%'))
);
COMMENT ON TABLE project_final_plan_archive_operations IS
  'Journal physique projet D3; séparé du journal V1 0135 et du commit projet 0180.';
COMMENT ON TABLE project_final_plan_archive_objects IS
  'Inventaire immuable des objets physiques d''un plan projet; aucune donnée métier, aucun secret.';

ALTER TABLE project_final_plan_archive_operations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_final_plan_archive_operations;
CREATE POLICY tenant_isolation ON project_final_plan_archive_operations
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
ALTER TABLE project_final_plan_archive_objects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_final_plan_archive_objects;
CREATE POLICY tenant_isolation ON project_final_plan_archive_objects
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_final_plan_archive_operations FROM PUBLIC, onir_app, onir_platform_admin;
REVOKE ALL ON project_final_plan_archive_objects FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_final_plan_archive_operations TO onir_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_final_plan_archive_objects TO onir_app;

-- Exact logical storage usage for the current tenant. The SECURITY DEFINER
-- owner bypasses row-level visibility so private owner fiches (invisible in the
-- runtime snapshot) are included; the function is scoped to the transaction's
-- app.organization_id and exposes only two aggregates, never row data.
CREATE OR REPLACE FUNCTION organization_storage_usage_exact()
RETURNS TABLE(max_storage_bytes bigint, used_bytes bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT o.max_storage_bytes,
         (
           COALESCE((SELECT sum(a.size_bytes) FROM conversation_attachments a WHERE a.organization_id = o.id), 0)
           + COALESCE((SELECT sum(r.size_bytes) FROM fiche_resources r WHERE r.organization_id = o.id), 0)
           + COALESCE((SELECT sum(t.size_bytes) FROM template_param_assets t WHERE t.organization_id = o.id), 0)
           + COALESCE((SELECT sum((f.data->>'sizeBytes')::bigint)
                         FROM fiches f
                        WHERE f.organization_id = o.id
                          AND f.data ? 'sizeBytes'
                          AND (f.data->>'sizeBytes') ~ '^[0-9]+$'), 0)
         )::bigint AS used_bytes
    FROM organizations o
   WHERE o.id = NULLIF(current_setting('app.organization_id', true), '')::uuid
$$;
COMMENT ON FUNCTION organization_storage_usage_exact() IS
  'Agrégat logique exact du stockage courant, y compris les fiches owner masquées par RLS.';
REVOKE ALL ON FUNCTION organization_storage_usage_exact() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION organization_storage_usage_exact() TO onir_app;
