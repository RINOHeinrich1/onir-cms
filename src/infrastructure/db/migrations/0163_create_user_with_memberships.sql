-- 0163_create_user_with_memberships.sql
CREATE OR REPLACE FUNCTION auth_create_user_with_memberships(
  p_email text, p_name text, p_password_hash text, p_role text,
  p_is_super_admin boolean, p_must_change_password boolean, p_actif boolean,
  p_memberships jsonb
)
RETURNS TABLE (
  id uuid, email text, name text, password_hash text, role text,
  is_super_admin boolean, last_active_organization_id uuid,
  must_change_password boolean, actif boolean, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
DECLARE
  v_user uuid;
  v_first_org uuid;
  v_item jsonb;
  v_org uuid;
  v_role text;
BEGIN
  IF p_memberships IS NULL OR jsonb_array_length(p_memberships) = 0 THEN
    RAISE EXCEPTION 'Au moins une organisation est requise' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO users (email, name, password_hash, role, is_super_admin, must_change_password, actif)
  VALUES (p_email, p_name, p_password_hash, p_role, p_is_super_admin, p_must_change_password, p_actif)
  RETURNING users.id INTO v_user;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_memberships) LOOP
    v_org := (v_item->>'organizationId')::uuid;
    v_role := v_item->>'role';
    IF v_org IS NULL OR v_role IS NULL THEN
      RAISE EXCEPTION 'Membership invalide' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO organization_members (organization_id, user_id, role, created_by)
      VALUES (v_org, v_user, v_role, v_user)
      ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now();
    IF v_first_org IS NULL THEN v_first_org := v_org; END IF;
  END LOOP;
  UPDATE users SET last_active_organization_id = v_first_org, updated_at = now() WHERE users.id = v_user;
  RETURN QUERY SELECT u.id, u.email, u.name, u.password_hash, u.role::text, u.is_super_admin,
    u.last_active_organization_id, u.must_change_password, u.actif, u.created_at, u.updated_at
    FROM users u WHERE u.id = v_user;
END $$;
REVOKE ALL ON FUNCTION auth_create_user_with_memberships(text, text, text, text, boolean, boolean, boolean, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_create_user_with_memberships(text, text, text, text, boolean, boolean, boolean, jsonb) TO onir_app;
