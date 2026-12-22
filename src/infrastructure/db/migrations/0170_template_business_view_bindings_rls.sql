-- 0170_template_business_view_bindings_rls.sql
ALTER TABLE business_view_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_business_view_attachments ON business_view_attachments;
CREATE POLICY tenant_isolation_business_view_attachments ON business_view_attachments
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());

ALTER TABLE template_business_view_bindings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_template_business_view_bindings ON template_business_view_bindings;
CREATE POLICY tenant_isolation_template_business_view_bindings ON template_business_view_bindings
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON business_view_attachments TO onir_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON template_business_view_bindings TO onir_app;
