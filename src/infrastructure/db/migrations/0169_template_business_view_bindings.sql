-- 0169_template_business_view_bindings.sql
CREATE TABLE IF NOT EXISTS template_business_view_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  template_version_id uuid NOT NULL,
  contract_key text NOT NULL,
  link_id uuid NULL,
  surface text NOT NULL CHECK (surface IN ('page','widget','chat')),
  attachment_id uuid NOT NULL REFERENCES business_view_attachments (id) ON DELETE CASCADE,
  validated_contract_version integer NOT NULL,
  validated_contract_hash text NOT NULL,
  validated_semantic_hash text NOT NULL,
  published_at timestamptz NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_version_id, contract_key, link_id, surface)
);
CREATE INDEX IF NOT EXISTS template_bv_bindings_org_template_idx ON template_business_view_bindings (organization_id, template_version_id);
CREATE INDEX IF NOT EXISTS template_bv_bindings_attachment_idx ON template_business_view_bindings (attachment_id);
