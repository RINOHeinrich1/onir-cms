-- 0162_fix_membership_trigger.sql
CREATE OR REPLACE FUNCTION assert_user_has_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_user uuid;
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    v_user := NEW.id;
  ELSE
    v_user := OLD.user_id;
  END IF;
  IF EXISTS (SELECT 1 FROM users u WHERE u.id = v_user)
     AND NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = v_user) THEN
    RAISE EXCEPTION 'Un utilisateur doit appartenir à au moins une organisation (user_id=%)', v_user
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
