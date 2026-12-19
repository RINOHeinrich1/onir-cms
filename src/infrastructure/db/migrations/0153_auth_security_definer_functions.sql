-- 0153_auth_security_definer_functions.sql
-- Fonctions d'authentification pré-contexte (avant organisation active).
-- Exécutées avec les droits du propriétaire (onir_cms), jamais exposées comme bypass général.
CREATE OR REPLACE FUNCTION auth_find_session_with_user(p_token_hash text)
RETURNS TABLE (
  session_id uuid, token_hash text, user_id uuid, active_organization_id uuid,
  expires_at timestamptz, session_created_at timestamptz,
  user_email text, role text, is_super_admin boolean,
  last_active_organization_id uuid, must_change_password boolean, actif boolean,
  user_created_at timestamptz, user_updated_at timestamptz,
  org_id uuid, org_name text, org_suspended_at timestamptz,
  org_created_by uuid, org_created_at timestamptz, org_updated_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT s.id, s.token_hash, s.user_id, s.active_organization_id,
         s.expires_at, s.created_at,
         u.email, u.role::text, u.is_super_admin,
         u.last_active_organization_id, u.must_change_password, u.actif,
         u.created_at, u.updated_at,
         o.id, o.name, o.suspended_at, o.created_by, o.created_at, o.updated_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN organizations o ON o.id = s.active_organization_id
   WHERE s.token_hash = p_token_hash;
$$;
CREATE OR REPLACE FUNCTION auth_create_session(
  p_token_hash text, p_user_id uuid, p_active_organization_id uuid, p_expires_at timestamptz
)
RETURNS TABLE (id uuid, token_hash text, user_id uuid, active_organization_id uuid, expires_at timestamptz, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  INSERT INTO sessions (token_hash, user_id, active_organization_id, expires_at)
  VALUES (p_token_hash, p_user_id, p_active_organization_id, p_expires_at)
  RETURNING sessions.id, sessions.token_hash, sessions.user_id, sessions.active_organization_id, sessions.expires_at, sessions.created_at;
$$;
CREATE OR REPLACE FUNCTION auth_set_session_organization(p_session_id uuid, p_organization_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  UPDATE sessions SET active_organization_id = p_organization_id WHERE id = p_session_id;
$$;
CREATE OR REPLACE FUNCTION auth_delete_session(p_token_hash text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  DELETE FROM sessions WHERE token_hash = p_token_hash;
$$;
CREATE OR REPLACE FUNCTION auth_delete_user_sessions(p_user_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  DELETE FROM sessions WHERE user_id = p_user_id;
$$;
REVOKE ALL ON FUNCTION auth_find_session_with_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_create_session(text, uuid, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_set_session_organization(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_delete_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_delete_user_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_session_with_user(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_create_session(text, uuid, uuid, timestamptz) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_set_session_organization(uuid, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_delete_session(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_delete_user_sessions(uuid) TO onir_app;
