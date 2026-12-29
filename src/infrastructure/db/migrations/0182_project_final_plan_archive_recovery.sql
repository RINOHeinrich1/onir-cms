-- ADR-0198 UI05-C3-D3: bounded multi-tenant candidate scan for the durable
-- physical recovery worker. Only opaque operation/tenant identifiers and state
-- are exposed; the worker then enters each tenant's RLS context to recover.
CREATE OR REPLACE FUNCTION project_final_plan_archive_recovery_candidates(max_rows integer DEFAULT 20)
RETURNS TABLE(organization_id uuid, operation_id uuid, archive_state text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT o.organization_id, o.id, o.state
    FROM project_final_plan_archive_operations o
   WHERE o.state NOT IN ('committed', 'cleaned')
   ORDER BY o.updated_at ASC, o.id ASC
   LIMIT LEAST(GREATEST(COALESCE(max_rows, 20), 1), 50)
$$;
COMMENT ON FUNCTION project_final_plan_archive_recovery_candidates(integer) IS
  'Candidats bornés (<=50) de récupération physique multi-tenant, sans secret ni contenu.';
REVOKE ALL ON FUNCTION project_final_plan_archive_recovery_candidates(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_final_plan_archive_recovery_candidates(integer) TO onir_app;
