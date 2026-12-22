-- 0166_business_view_parameter_contracts_rls.sql
ALTER TABLE business_view_parameter_contracts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_business_view_parameter_contracts ON business_view_parameter_contracts;
CREATE POLICY tenant_isolation_business_view_parameter_contracts ON business_view_parameter_contracts
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());

GRANT SELECT, INSERT ON business_view_parameter_contracts TO onir_app;
REVOKE UPDATE, DELETE ON business_view_parameter_contracts FROM onir_app;
