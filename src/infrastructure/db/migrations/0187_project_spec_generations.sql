-- ADR-0198 UI05-D3: réservation durable et résultat de génération de ProjectSpec.
-- Le bundle validé onir.project-bundle v1 est stocké comme brouillon serveur ;
-- aucune création métier/installation/activation. Idempotence par contexte de
-- génération (cadrage + confirmations + template), tentatives D1 déterministes.
CREATE TABLE project_spec_generations (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  generation_hash text NOT NULL CHECK (generation_hash ~ '^[a-f0-9]{64}$'),
  framing_request_hash text NOT NULL CHECK (framing_request_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'completed', 'failed')),
  result jsonb,
  failure_code text,
  attempts_used integer NOT NULL DEFAULT 0 CHECK (attempts_used BETWEEN 0 AND 16),
  attempt_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, session_id, generation_hash),
  CHECK (cardinality(attempt_ids) = attempts_used),
  CHECK (
    (state = 'completed' AND result IS NOT NULL)
    OR (state <> 'completed' AND result IS NULL)
  ),
  CHECK (
    failure_code IS NULL
    OR (length(failure_code) BETWEEN 1 AND 80 AND failure_code ~ '^[a-z0-9_.:-]+$')
  )
);
CREATE INDEX project_spec_generations_session_idx
  ON project_spec_generations (organization_id, session_id, created_at);
ALTER TABLE project_spec_generations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_spec_generations;
CREATE POLICY tenant_isolation ON project_spec_generations
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_spec_generations FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT, UPDATE ON project_spec_generations TO onir_app;
COMMENT ON TABLE project_spec_generations IS
  'Générations de ProjectSpec v1 réservées/complétées par tenant ; aucun effet métier.';
