-- 0165_business_view_parameter_contracts.sql
ALTER TABLE business_views
  ADD COLUMN IF NOT EXISTS parameter_contract_version integer,
  ADD COLUMN IF NOT EXISTS parameter_contract_hash text,
  ADD COLUMN IF NOT EXISTS parameter_semantic_hash text,
  ADD COLUMN IF NOT EXISTS runtime_defaults jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS business_view_parameter_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_view_id uuid NOT NULL REFERENCES business_views (id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  contract jsonb NOT NULL,
  contract_hash text NOT NULL,
  semantic_hash text NOT NULL,
  compatibility_status text CHECK (compatibility_status IN ('compatible', 'needs_validation', 'incompatible')),
  published_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NULL,
  UNIQUE (business_view_id, version)
);

CREATE INDEX IF NOT EXISTS business_view_parameter_contracts_org_view_version_idx
  ON business_view_parameter_contracts (organization_id, business_view_id, version DESC);

CREATE OR REPLACE FUNCTION forbid_business_view_parameter_contract_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Une version publiée de contrat de paramètres est immuable' USING ERRCODE = 'check_violation';
END $$;

DROP TRIGGER IF EXISTS business_view_parameter_contracts_immutable ON business_view_parameter_contracts;
CREATE TRIGGER business_view_parameter_contracts_immutable
  BEFORE UPDATE ON business_view_parameter_contracts
  FOR EACH ROW EXECUTE FUNCTION forbid_business_view_parameter_contract_update();
