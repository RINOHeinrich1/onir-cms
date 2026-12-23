-- Restore transaction-scoped session/user locks for the RLS runtime import.
-- Only this specific authenticated session in the active tenant can be read.
-- Locks survive until the caller commits/rolls back; normal session lookup is unchanged.
CREATE OR REPLACE FUNCTION public.auth_lock_bundle_import_session(
  p_token_hash text, p_session_id uuid, p_user_id uuid, p_organization_id uuid
)
RETURNS TABLE (
  session_id uuid, user_id uuid, active_organization_id uuid,
  expires_at timestamptz, is_super_admin boolean, actif boolean,
  org_suspended_at timestamptz
)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.id, s.user_id, s.active_organization_id, s.expires_at,
         u.is_super_admin, u.actif, o.suspended_at
    FROM public.sessions s
    JOIN public.users u ON u.id = s.user_id
    JOIN public.organizations o ON o.id = s.active_organization_id
   WHERE p_organization_id = public.current_org_id()
     AND s.token_hash = p_token_hash
     AND s.id = p_session_id
     AND s.user_id = p_user_id
     AND s.active_organization_id = p_organization_id
   FOR SHARE OF s, u;
$$;

REVOKE ALL ON FUNCTION public.auth_lock_bundle_import_session(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lock_bundle_import_session(text, uuid, uuid, uuid) TO onir_app;
