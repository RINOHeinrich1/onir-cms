-- 0161_backfill_membership_constraint.sql
-- Tout utilisateur doit appartenir à au moins une organisation.
DO $$
DECLARE
  u RECORD;
  v_base text;
  v_name text;
  v_org uuid;
  v_attempt int;
BEGIN
  FOR u IN
    SELECT usr.id, usr.email, usr.role, usr.is_super_admin
      FROM users usr
     WHERE NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = usr.id)
  LOOP
    IF u.is_super_admin = true OR u.role = 'admin' THEN
      v_base := regexp_replace(split_part(lower(u.email), '@', 1), '[^a-z0-9]', '_', 'g');
      IF v_base = '' OR v_base IS NULL THEN
        v_base := 'utilisateur_' || replace(u.id::text, '-', '');
      END IF;
      v_base := left(v_base, 120);
      v_org := NULL;
      FOR v_attempt IN 1..50 LOOP
        v_name := CASE WHEN v_attempt = 1 THEN v_base ELSE left(v_base, 120 - length('_' || v_attempt)) || '_' || v_attempt END;
        INSERT INTO organizations (name, created_by) VALUES (v_name, u.id)
          ON CONFLICT DO NOTHING RETURNING id INTO v_org;
        EXIT WHEN v_org IS NOT NULL;
      END LOOP;
      IF v_org IS NULL THEN RAISE EXCEPTION 'Backfill organisation impossible pour %', u.email; END IF;
      INSERT INTO organization_members (organization_id, user_id, role, created_by)
        VALUES (v_org, u.id, 'admin', u.id);
      UPDATE users SET last_active_organization_id = v_org, updated_at = now() WHERE id = u.id;
    ELSE
      DELETE FROM sessions WHERE user_id = u.id;
      DELETE FROM organization_members WHERE user_id = u.id;
      DELETE FROM users WHERE id = u.id;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION assert_user_has_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_user uuid;
BEGIN
  v_user := CASE WHEN TG_TABLE_NAME = 'users' THEN NEW.id ELSE OLD.user_id END;
  IF EXISTS (SELECT 1 FROM users u WHERE u.id = v_user)
     AND NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = v_user) THEN
    RAISE EXCEPTION 'Un utilisateur doit appartenir à au moins une organisation (user_id=%)', v_user
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS users_require_membership ON users;
CREATE CONSTRAINT TRIGGER users_require_membership AFTER INSERT OR UPDATE ON users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_user_has_membership();
DROP TRIGGER IF EXISTS organization_members_require_user_membership ON organization_members;
CREATE CONSTRAINT TRIGGER organization_members_require_user_membership AFTER DELETE OR UPDATE ON organization_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_user_has_membership();

CREATE OR REPLACE FUNCTION assert_organization_delete_keeps_members() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM organization_members m
     WHERE m.organization_id = OLD.id
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id)
       AND NOT EXISTS (
         SELECT 1 FROM organization_members m2
          WHERE m2.user_id = m.user_id AND m2.organization_id <> OLD.id
       )
  ) THEN
    RAISE EXCEPTION 'Suppression de l''organisation % interdite : elle laisserait des utilisateurs sans organisation', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS organizations_keep_members ON organizations;
CREATE CONSTRAINT TRIGGER organizations_keep_members AFTER DELETE ON organizations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_organization_delete_keeps_members();
