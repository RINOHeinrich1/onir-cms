-- ADR-0198 UI05-B2: public platform discovery metadata, not packages or assignments.
-- Append-only revisions, exact portable identity. No tenant/private metadata.
CREATE TABLE project_template_catalog_revisions (
  publisher_id text NOT NULL CHECK (length(publisher_id) BETWEEN 1 AND 120),
  template_key text NOT NULL CHECK (length(template_key) BETWEEN 1 AND 120 AND template_key ~ '^[a-z][a-z0-9-]*$'),
  version text NOT NULL CHECK (length(version) BETWEEN 1 AND 80 AND version ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'),
  revision integer NOT NULL CHECK (revision > 0),
  active boolean NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(description) <= 1000),
  recommendation jsonb CHECK (recommendation IS NULL OR jsonb_typeof(recommendation) = 'object'),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publisher_id, template_key, version, revision)
);
COMMENT ON TABLE project_template_catalog_revisions IS
  'Descripteurs plateforme publics et versionnés, non exécutables; aucune installation ni ressource privée.';

-- Runtime can only read this global platform catalogue, including revision
-- history; publication is reserved to the audited platform administration path.
REVOKE ALL ON project_template_catalog_revisions FROM PUBLIC, onir_app, onir_platform_admin;
GRANT SELECT ON project_template_catalog_revisions TO onir_app;
GRANT SELECT, INSERT ON project_template_catalog_revisions TO onir_platform_admin;
