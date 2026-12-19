-- 0154_auth_identity_read_functions.sql
-- Lectures d'identité pré-contexte / résolution d'organisation.
CREATE OR REPLACE FUNCTION auth_find_user_by_email(p_email text)
RETURNS TABLE (
  id uuid, email text, name text, password_hash text, role text,
  is_super_admin boolean, last_active_organization_id uuid,
  must_change_password boolean, actif boolean, created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT u.id, u.email, u.name, u.password_hash, u.role::text,
         u.is_super_admin, u.last_active_organization_id,
         u.must_change_password, u.actif, u.created_at, u.updated_at
    FROM users u WHERE u.email = p_email;
$$;
CREATE OR REPLACE FUNCTION auth_find_user_by_id(p_user_id uuid)
RETURNS TABLE (
  id uuid, email text, name text, password_hash text, role text,
  is_super_admin boolean, last_active_organization_id uuid,
  must_change_password boolean, actif boolean, created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT u.id, u.email, u.name, u.password_hash, u.role::text,
         u.is_super_admin, u.last_active_organization_id,
         u.must_change_password, u.actif, u.created_at, u.updated_at
    FROM users u WHERE u.id = p_user_id;
$$;
CREATE OR REPLACE FUNCTION auth_find_organization_by_id(p_organization_id uuid)
RETURNS TABLE (
  id uuid, name text, suspended_at timestamptz, max_chatbots integer,
  limit_profile_id uuid, created_by uuid, created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT o.id, o.name, o.suspended_at, o.max_chatbots, o.limit_profile_id,
         o.created_by, o.created_at, o.updated_at
    FROM organizations o WHERE o.id = p_organization_id;
$$;
CREATE OR REPLACE FUNCTION auth_list_organizations_for_user(p_user_id uuid)
RETURNS TABLE (
  id uuid, name text, suspended_at timestamptz, max_chatbots integer,
  limit_profile_id uuid, created_by uuid, created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT o.id, o.name, o.suspended_at, o.max_chatbots, o.limit_profile_id,
         o.created_by, o.created_at, o.updated_at
    FROM organizations o
    JOIN organization_members m ON m.organization_id = o.id
   WHERE m.user_id = p_user_id ORDER BY lower(o.name);
$$;
CREATE OR REPLACE FUNCTION auth_find_membership_role(p_organization_id uuid, p_user_id uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT m.role::text FROM organization_members m
   WHERE m.organization_id = p_organization_id AND m.user_id = p_user_id;
$$;
CREATE OR REPLACE FUNCTION auth_list_memberships_for_user(p_user_id uuid)
RETURNS TABLE (
  organization_id uuid, user_id uuid, role text, created_by uuid,
  created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT m.organization_id, m.user_id, m.role::text, m.created_by, m.created_at, m.updated_at
    FROM organization_members m WHERE m.user_id = p_user_id ORDER BY m.created_at ASC;
$$;
REVOKE ALL ON FUNCTION auth_find_user_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_user_by_id(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_organization_by_id(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_list_organizations_for_user(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_membership_role(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_list_memberships_for_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_user_by_email(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_find_user_by_id(uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_find_organization_by_id(uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_list_organizations_for_user(uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_find_membership_role(uuid, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_list_memberships_for_user(uuid) TO onir_app;
