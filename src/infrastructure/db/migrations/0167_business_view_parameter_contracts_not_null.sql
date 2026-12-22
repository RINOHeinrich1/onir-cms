-- 0167_business_view_parameter_contracts_not_null.sql
ALTER TABLE business_views
  ALTER COLUMN parameter_contract_version SET NOT NULL,
  ALTER COLUMN parameter_contract_hash SET NOT NULL,
  ALTER COLUMN parameter_semantic_hash SET NOT NULL;
