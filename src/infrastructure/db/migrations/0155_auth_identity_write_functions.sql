-- 0155_auth_identity_write_functions.sql
-- Écritures d'identité encadrées (login/invitation) avant contexte organisation.
CREATE OR REPLACE FUNCTION auth_create_user(
  p_email text, p_name text, p_password_hash text, p_role text,
  p_is_super_admin boolean, p_must_change_password boolean, p_actif boolean
)
RETURNS TABLE (
  id uuid, email text, name text, password_hash text, role text,
  is_super_admin boolean, last_active_organization_id uuid,
  must_change_password boolean, actif boolean, created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  INSERT INTO users (email, name, password_hash, role, is_super_admin, must_change_password, actif)
  VALUES (p_email, p_name, p_password_hash, p_role, p_is_super_admin, p_must_change_password, p_actif)
  RETURNING users.id, users.email, users.name, users.password_hash, users.role::text,
            users.is_super_admin, users.last_active_organization_id,
            users.must_change_password, users.actif, users.created_at, users.updated_at;
$$;
CREATE OR REPLACE FUNCTION auth_find_user_for_update_by_email(p_email text)
RETURNS TABLE (
  id uuid, password_hash text, role text, is_super_admin boolean,
  must_change_password boolean, actif boolean, name text
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  SELECT u.id, u.password_hash, u.role::text, u.is_super_admin,
         u.must_change_password, u.actif, u.name
    FROM users u WHERE lower(u.email) = lower(p_email) FOR UPDATE;
$$;
CREATE OR REPLACE FUNCTION auth_update_user_name(p_user_id uuid, p_name text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  UPDATE users SET name = p_name, updated_at = now() WHERE id = p_user_id;
$$;
CREATE OR REPLACE FUNCTION auth_update_user_role_and_org(p_user_id uuid, p_role text, p_organization_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  UPDATE users SET role = p_role, last_active_organization_id = p_organization_id, updated_at = now()
   WHERE id = p_user_id;
$$;
CREATE OR REPLACE FUNCTION auth_update_user_last_organization(p_user_id uuid, p_organization_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  UPDATE users SET last_active_organization_id = p_organization_id, updated_at = now()
   WHERE id = p_user_id;
$$;
REVOKE ALL ON FUNCTION auth_create_user(text, text, text, text, boolean, boolean, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_user_for_update_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_update_user_name(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_update_user_role_and_org(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_update_user_last_organization(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_create_user(text, text, text, text, boolean, boolean, boolean) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_find_user_for_update_by_email(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_update_user_name(uuid, text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_update_user_role_and_org(uuid, text, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_update_user_last_organization(uuid, uuid) TO onir_app;
