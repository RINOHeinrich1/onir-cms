-- 0156_sessions_rls.sql
-- Les sessions ne sont jamais lues/écrites directement par onir_app :
-- tout passe par les fonctions auth_* SECURITY DEFINER.
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sessions_auth_functions_only ON sessions;
CREATE POLICY sessions_auth_functions_only ON sessions
  USING (false) WITH CHECK (false);
