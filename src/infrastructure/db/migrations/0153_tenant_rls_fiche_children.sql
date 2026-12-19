-- 0153_tenant_rls_fiche_children.sql
ALTER TABLE fiche_chat_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_fiche_chat_links ON fiche_chat_links;
CREATE POLICY tenant_isolation_fiche_chat_links ON fiche_chat_links
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());

ALTER TABLE fiche_resources ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_fiche_resources ON fiche_resources;
CREATE POLICY tenant_isolation_fiche_resources ON fiche_resources
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());

ALTER TABLE fiche_collecte_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_fiche_collecte_versions ON fiche_collecte_versions;
CREATE POLICY tenant_isolation_fiche_collecte_versions ON fiche_collecte_versions
  USING (EXISTS (
    SELECT 1 FROM fiche_collectes m
     WHERE m.id = fiche_collecte_versions.fiche_collecte_id
       AND m.organization_id = current_org_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM fiche_collectes m
     WHERE m.id = fiche_collecte_versions.fiche_collecte_id
       AND m.organization_id = current_org_id()
  ));
