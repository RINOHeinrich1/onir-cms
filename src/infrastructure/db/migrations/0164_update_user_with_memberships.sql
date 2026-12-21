-- 0164_update_user_with_memberships.sql
CREATE OR REPLACE FUNCTION auth_update_user_with_memberships(
  p_user_id uuid, p_actif boolean, p_password_hash text, p_memberships jsonb
)
RETURNS TABLE (
  id uuid, email text, name text, password_hash text, role text,
  is_super_admin boolean, last_active_organization_id uuid,
  must_change_password boolean, actif boolean, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
DECLARE
  v_item jsonb; v_org uuid; v_role text; v_first uuid; v_role_mirror text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION 'Utilisateur introuvable' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_memberships IS NULL OR jsonb_array_length(p_memberships) = 0 THEN
    RAISE EXCEPTION 'Au moins une organisation est requise' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM organization_members m
   WHERE m.user_id = p_user_id
     AND m.organization_id NOT IN (
       SELECT (elem->>'organizationId')::uuid FROM jsonb_array_elements(p_memberships) elem
     );
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_memberships) LOOP
    v_org := (v_item->>'organizationId')::uuid;
    v_role := v_item->>'role';
    IF v_org IS NULL OR v_role IS NULL THEN
      RAISE EXCEPTION 'Membership invalide' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO organization_members (organization_id, user_id, role, created_by)
      VALUES (v_org, p_user_id, v_role, p_user_id)
      ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now();
    IF v_first IS NULL THEN v_first := v_org; v_role_mirror := v_role; END IF;
  END LOOP;
  UPDATE users
     SET actif = COALESCE(p_actif, actif),
         password_hash = COALESCE(p_password_hash, password_hash),
         must_change_password = CASE WHEN p_password_hash IS NOT NULL THEN true ELSE must_change_password END,
         role = COALESCE(v_role_mirror, role),
         last_active_organization_id = CASE
           WHEN last_active_organization_id IN (SELECT (elem->>'organizationId')::uuid FROM jsonb_array_elements(p_memberships) elem)
             THEN last_active_organization_id ELSE v_first END,
         updated_at = now()
   WHERE id = p_user_id;
  RETURN QUERY SELECT u.id, u.email, u.name, u.password_hash, u.role::text, u.is_super_admin,
    u.last_active_organization_id, u.must_change_password, u.actif, u.created_at, u.updated_at
    FROM users u WHERE u.id = p_user_id;
END $$;
REVOKE ALL ON FUNCTION auth_update_user_with_memberships(uuid, boolean, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_update_user_with_memberships(uuid, boolean, text, jsonb) TO onir_app;
