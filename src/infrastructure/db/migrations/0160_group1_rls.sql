-- 0160_group1_rls.sql — RLS Groupe 1 (identités / organisations)
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_organizations ON organizations;
CREATE POLICY tenant_isolation_organizations ON organizations
  USING (id = current_org_id()) WITH CHECK (id = current_org_id());

ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_organization_members ON organization_members;
CREATE POLICY tenant_isolation_organization_members ON organization_members
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());

ALTER TABLE organization_invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_organization_invitations ON organization_invitations;
CREATE POLICY tenant_isolation_organization_invitations ON organization_invitations
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_users ON users;
CREATE POLICY tenant_isolation_users ON users
  USING (EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = users.id AND m.organization_id = current_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = users.id AND m.organization_id = current_org_id()));
