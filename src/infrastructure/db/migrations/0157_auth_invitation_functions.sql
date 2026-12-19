-- 0157_auth_invitation_functions.sql
CREATE OR REPLACE FUNCTION auth_find_organization_by_name(p_name text)
RETURNS TABLE (id uuid, name text, suspended_at timestamptz, max_chatbots integer, limit_profile_id uuid, created_by uuid, created_at timestamptz, updated_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT o.id, o.name, o.suspended_at, o.max_chatbots, o.limit_profile_id, o.created_by, o.created_at, o.updated_at
    FROM organizations o WHERE lower(o.name) = lower(p_name);
$$;
CREATE OR REPLACE FUNCTION auth_find_organization_for_update_by_id(p_id uuid)
RETURNS TABLE (id uuid, name text, suspended_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  SELECT o.id, o.name, o.suspended_at FROM organizations o WHERE o.id = p_id FOR UPDATE;
$$;
CREATE OR REPLACE FUNCTION auth_check_membership_exists(p_organization_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = p_organization_id AND m.user_id = p_user_id);
$$;
CREATE OR REPLACE FUNCTION auth_insert_membership(p_organization_id uuid, p_user_id uuid, p_role text, p_created_by uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  INSERT INTO organization_members (organization_id, user_id, role, created_by) VALUES (p_organization_id, p_user_id, p_role, p_created_by);
$$;
CREATE OR REPLACE FUNCTION auth_count_memberships_for_user(p_user_id uuid)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT count(*)::int FROM organization_members m WHERE m.user_id = p_user_id;
$$;
CREATE OR REPLACE FUNCTION auth_create_organization(p_name text, p_created_by uuid)
RETURNS TABLE (id uuid, name text, suspended_at timestamptz, max_chatbots integer, limit_profile_id uuid, created_by uuid, created_at timestamptz, updated_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  INSERT INTO organizations (name, created_by) VALUES (p_name, p_created_by)
  RETURNING organizations.id, organizations.name, organizations.suspended_at, organizations.max_chatbots, organizations.limit_profile_id, organizations.created_by, organizations.created_at, organizations.updated_at;
$$;
CREATE OR REPLACE FUNCTION auth_create_personal_organization(p_base_name text, p_user_id uuid)
RETURNS TABLE (id uuid, name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
DECLARE
  v_name text; v_id uuid;
BEGIN
  FOR i IN 1..50 LOOP
    v_name := left(coalesce(nullif(trim(p_base_name), ''), 'Nouvelle organisation'), 120);
    IF i > 1 THEN v_name := left(v_name, 120 - length(' (' || i || ')')) || ' (' || i || ')'; END IF;
    INSERT INTO organizations (name, created_by) VALUES (v_name, p_user_id)
      ON CONFLICT DO NOTHING RETURNING organizations.id INTO v_id;
    IF v_id IS NOT NULL THEN RETURN QUERY SELECT v_id, v_name; RETURN; END IF;
  END LOOP;
  RAISE EXCEPTION 'Impossible de nommer l''organisation personnelle';
END $$;
CREATE OR REPLACE FUNCTION auth_find_invitation_by_token_hash(p_token_hash text)
RETURNS TABLE (id uuid, token_hash text, token_enc text, organization_id uuid, limit_profile_id uuid, role text, invited_by uuid, expires_at timestamptz, accepted_at timestamptz, accepted_by uuid, accepted_email text, accepted_name text, revoked_at timestamptz, created_at timestamptz, provisioning jsonb, organization_name text, invited_by_email text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT i.id, i.token_hash, i.token_enc, i.organization_id, i.limit_profile_id, i.role::text, i.invited_by,
         i.expires_at, i.accepted_at, i.accepted_by, i.accepted_email, i.accepted_name, i.revoked_at,
         i.created_at, i.provisioning, o.name, u.email
    FROM organization_invitations i
    LEFT JOIN organizations o ON o.id = i.organization_id
    JOIN users u ON u.id = i.invited_by
   WHERE i.token_hash = p_token_hash;
$$;
CREATE OR REPLACE FUNCTION auth_lock_invitation_by_token_hash(p_token_hash text)
RETURNS TABLE (id uuid, token_hash text, token_enc text, organization_id uuid, limit_profile_id uuid, role text, invited_by uuid, expires_at timestamptz, accepted_at timestamptz, accepted_by uuid, accepted_email text, accepted_name text, revoked_at timestamptz, created_at timestamptz, provisioning jsonb, organization_name text, invited_by_email text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  SELECT i.id, i.token_hash, i.token_enc, i.organization_id, i.limit_profile_id, i.role::text, i.invited_by,
         i.expires_at, i.accepted_at, i.accepted_by, i.accepted_email, i.accepted_name, i.revoked_at,
         i.created_at, i.provisioning, o.name, u.email
    FROM organization_invitations i
    LEFT JOIN organizations o ON o.id = i.organization_id
    JOIN users u ON u.id = i.invited_by
   WHERE i.token_hash = p_token_hash FOR UPDATE OF i;
$$;
CREATE OR REPLACE FUNCTION auth_mark_invitation_accepted(p_id uuid, p_user_id uuid, p_email text, p_name text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  UPDATE organization_invitations SET accepted_at = now(), accepted_by = p_user_id, accepted_email = p_email, accepted_name = p_name WHERE id = p_id;
$$;
REVOKE ALL ON FUNCTION auth_find_organization_by_name(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_organization_for_update_by_id(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_check_membership_exists(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_insert_membership(uuid, uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_count_memberships_for_user(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_create_organization(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_create_personal_organization(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_invitation_by_token_hash(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_lock_invitation_by_token_hash(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_mark_invitation_accepted(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_organization_by_name(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_find_organization_for_update_by_id(uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_check_membership_exists(uuid, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_insert_membership(uuid, uuid, text, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_count_memberships_for_user(uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_create_organization(text, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_create_personal_organization(text, uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_find_invitation_by_token_hash(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_lock_invitation_by_token_hash(text) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_mark_invitation_accepted(uuid, uuid, text, text) TO onir_app;
