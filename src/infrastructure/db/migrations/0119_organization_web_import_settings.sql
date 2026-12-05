-- 0119_organization_web_import_settings.sql — limites d'import web par organisation.

CREATE TABLE IF NOT EXISTS organization_web_import_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  max_chars integer NOT NULL DEFAULT 40000,
  max_pages integer NOT NULL DEFAULT 5,
  max_depth integer NOT NULL DEFAULT 1,
  max_page_bytes integer NOT NULL DEFAULT 1048576,
  timeout_ms integer NOT NULL DEFAULT 10000,
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_web_import_max_chars_check CHECK (max_chars BETWEEN 4000 AND 200000),
  CONSTRAINT organization_web_import_max_pages_check CHECK (max_pages BETWEEN 1 AND 20),
  CONSTRAINT organization_web_import_max_depth_check CHECK (max_depth BETWEEN 0 AND 3),
  CONSTRAINT organization_web_import_max_page_bytes_check CHECK (max_page_bytes BETWEEN 1048576 AND 5242880),
  CONSTRAINT organization_web_import_timeout_ms_check CHECK (timeout_ms BETWEEN 5000 AND 60000)
);

COMMENT ON TABLE organization_web_import_settings IS
  'Limites du crawler web utilisé par la génération IA et l''import de connaissances.';
