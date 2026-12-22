-- 0168_business_view_attachments.sql
CREATE TABLE IF NOT EXISTS business_view_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  business_view_id uuid NOT NULL REFERENCES business_views (id) ON DELETE CASCADE,
  chat_link_id uuid NOT NULL REFERENCES chat_links (id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  surfaces text[] NOT NULL DEFAULT ARRAY['page']::text[] CHECK (surfaces <@ ARRAY['page','widget','chat']::text[] AND cardinality(surfaces) >= 1),
  parameter_bindings jsonb NOT NULL DEFAULT '{}'::jsonb,
  runtime_defaults jsonb NOT NULL DEFAULT '{}'::jsonb,
  exposed_columns jsonb NOT NULL DEFAULT '[]'::jsonb,
  cache_ttl_seconds integer NOT NULL DEFAULT 60 CHECK (cache_ttl_seconds BETWEEN 0 AND 3600),
  validated_contract_version integer NOT NULL,
  validated_contract_hash text NOT NULL,
  validated_semantic_hash text NOT NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, business_view_id, chat_link_id)
);
CREATE INDEX IF NOT EXISTS business_view_attachments_org_view_idx ON business_view_attachments (organization_id, business_view_id);
CREATE INDEX IF NOT EXISTS business_view_attachments_org_link_idx ON business_view_attachments (organization_id, chat_link_id);
