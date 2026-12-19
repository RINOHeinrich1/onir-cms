-- 0159_auth_invitation_full_functions.sql
CREATE OR REPLACE FUNCTION auth_find_invitation_by_id_full(p_id uuid)
RETURNS TABLE (id uuid, token_hash text, token_enc text, organization_id uuid, limit_profile_id uuid, role text, invited_by uuid, expires_at timestamptz, accepted_at timestamptz, accepted_by uuid, accepted_email text, accepted_name text, revoked_at timestamptz, created_at timestamptz, provisioning jsonb, organization_name text, invited_by_email text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public STABLE AS $$
  SELECT i.id, i.token_hash, i.token_enc, i.organization_id, i.limit_profile_id, i.role::text, i.invited_by,
         i.expires_at, i.accepted_at, i.accepted_by, i.accepted_email, i.accepted_name, i.revoked_at,
         i.created_at, i.provisioning, o.name, u.email
    FROM organization_invitations i
    LEFT JOIN organizations o ON o.id = i.organization_id
    JOIN users u ON u.id = i.invited_by
   WHERE i.id = p_id;
$$;
CREATE OR REPLACE FUNCTION auth_create_invitation(p_token_hash text, p_token_enc text, p_organization_id uuid, p_limit_profile_id uuid, p_role text, p_invited_by uuid, p_expires_at timestamptz, p_provisioning jsonb)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public VOLATILE AS $$
  INSERT INTO organization_invitations (token_hash, token_enc, organization_id, limit_profile_id, role, invited_by, expires_at, provisioning)
  VALUES (p_token_hash, p_token_enc, p_organization_id, p_limit_profile_id, p_role, p_invited_by, p_expires_at, p_provisioning)
  RETURNING id;
$$;
REVOKE ALL ON FUNCTION auth_find_invitation_by_id_full(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_create_invitation(text, text, uuid, uuid, text, uuid, timestamptz, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_invitation_by_id_full(uuid) TO onir_app;
GRANT EXECUTE ON FUNCTION auth_create_invitation(text, text, uuid, uuid, text, uuid, timestamptz, jsonb) TO onir_app;
