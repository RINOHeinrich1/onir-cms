-- 0158_auth_find_invitation_by_id.sql
CREATE OR REPLACE FUNCTION auth_find_invitation_by_id(p_id uuid)
RETURNS TABLE (id uuid, organization_id uuid, role text, invited_by uuid, token_enc text, limit_profile_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT i.id, i.organization_id, i.role::text, i.invited_by, i.token_enc, i.limit_profile_id
    FROM organization_invitations i WHERE i.id = p_id;
$$;
REVOKE ALL ON FUNCTION auth_find_invitation_by_id(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_invitation_by_id(uuid) TO onir_app;
