-- ADR-0198 UI05-D2: brouillons de cadrage validés (ProjectBrief + cadrage +
-- recommandations), persistés par session/acteur/empreinte de requête pour
-- reprendre un résultat validé sans régénération IA. Aucun secret, aucune
-- donnée de fiche privée, aucun second registre comptable.
CREATE TABLE project_brief_framings (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  result_version integer NOT NULL DEFAULT 1 CHECK (result_version = 1),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, session_id, request_hash)
);
CREATE INDEX project_brief_framings_session_idx
  ON project_brief_framings (organization_id, session_id, created_at);
ALTER TABLE project_brief_framings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_brief_framings;
CREATE POLICY tenant_isolation ON project_brief_framings
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
REVOKE ALL ON project_brief_framings FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT, INSERT ON project_brief_framings TO onir_app;
COMMENT ON TABLE project_brief_framings IS
  'Brouillons de cadrage projet validés (reprise sans régénération), append-only par tenant.';
