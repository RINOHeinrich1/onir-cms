-- 0140_app_scoped_profiles.sql
-- ADR-0180 : app_users et app_user_credentials deviennent scopés par application
-- (chat_link). Les profils existants sont rattachés/dupliqués par application.

ALTER TABLE chat_links
  ADD COLUMN IF NOT EXISTS profile_model_id uuid REFERENCES fiche_collectes (id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS chat_links_org_profile_model_uidx
  ON chat_links (organization_id, profile_model_id)
  WHERE profile_model_id IS NOT NULL;

ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS profile_model_id uuid REFERENCES fiche_collectes (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS profile_model_version integer,
  ADD COLUMN IF NOT EXISTS profile_data jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE app_user_credentials
  ADD COLUMN IF NOT EXISTS link_id uuid REFERENCES chat_links (id) ON DELETE CASCADE;

-- Rattachement des profils existants aux applications identifiables.
CREATE TEMP TABLE _app_user_links AS
SELECT DISTINCT p.id AS app_user_id, l.link_id
  FROM app_users p
  JOIN LATERAL (
    SELECT p.link_id AS link_id WHERE p.link_id IS NOT NULL
    UNION
    SELECT c.link_id FROM conversations c
     WHERE c.app_user_id = p.id AND c.organization_id = p.organization_id
    UNION
    SELECT cl.id AS link_id FROM chat_links cl
     WHERE cl.app_user_id = p.id AND cl.organization_id = p.organization_id
    UNION
    SELECT r.link_id FROM app_user_registrations r
     WHERE r.app_user_id = p.id AND r.organization_id = p.organization_id
    UNION
    SELECT c2.link_id
      FROM fiches f
      JOIN conversations c2 ON c2.id = f.conversation_id
     WHERE f.app_user_id = p.id AND f.organization_id = p.organization_id
  ) l ON true;

CREATE TEMP TABLE _app_user_canonical AS
SELECT app_user_id, MIN(link_id::text)::uuid AS link_id
  FROM _app_user_links
 GROUP BY app_user_id;

UPDATE app_users p
   SET link_id = c.link_id
  FROM _app_user_canonical c
 WHERE p.id = c.app_user_id;

-- Profils orphelins (aucune application identifiable) : détacher les fiches
-- sans conversation applicative, puis supprimer le profil.
UPDATE fiches f
   SET app_user_id = NULL
 WHERE f.app_user_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM _app_user_links l WHERE l.app_user_id = f.app_user_id);

DELETE FROM app_users p
 WHERE NOT EXISTS (SELECT 1 FROM _app_user_links l WHERE l.app_user_id = p.id);

-- L'ancienne unicité (organisation, email) gêne la duplication par application.
ALTER TABLE app_user_credentials DROP CONSTRAINT IF EXISTS app_user_credentials_email_unique;
DROP INDEX IF EXISTS app_user_credentials_email_unique;

-- Duplication des profils utilisés sur plusieurs applications + remappage.
DO $$
DECLARE
  r RECORD;
  new_id uuid;
BEGIN
  FOR r IN
    SELECT l.app_user_id AS old_id, l.link_id AS target_link
      FROM _app_user_links l
      JOIN app_users p ON p.id = l.app_user_id
     WHERE l.link_id <> p.link_id
  LOOP
    new_id := gen_random_uuid();
    INSERT INTO app_users (
      id, organization_id, nom, prenom, nature, email, activite, fonction, detail,
      origine, link_id, created_by, created_at, updated_at,
      profile_model_id, profile_model_version, profile_data
    )
    SELECT
      new_id, organization_id, nom, prenom, nature, email, activite, fonction, detail,
      origine, r.target_link, created_by, created_at, updated_at,
      profile_model_id, profile_model_version, profile_data
      FROM app_users
     WHERE id = r.old_id;

    UPDATE conversations
       SET app_user_id = new_id
     WHERE organization_id = (SELECT organization_id FROM app_users WHERE id = r.old_id)
       AND app_user_id = r.old_id AND link_id = r.target_link;

    UPDATE chat_links
       SET app_user_id = new_id
     WHERE id = r.target_link AND app_user_id = r.old_id;

    UPDATE fiches f
       SET app_user_id = new_id
      FROM conversations c
     WHERE f.conversation_id = c.id
       AND f.organization_id = c.organization_id
       AND f.app_user_id = r.old_id
       AND c.link_id = r.target_link;

    UPDATE app_user_registrations
       SET app_user_id = new_id
     WHERE app_user_id = r.old_id AND link_id = r.target_link;

    UPDATE app_user_sessions
       SET app_user_id = new_id
     WHERE app_user_id = r.old_id AND link_id = r.target_link;

    UPDATE app_user_auth_challenges
       SET app_user_id = new_id
     WHERE app_user_id = r.old_id AND link_id = r.target_link;

    IF to_regclass('public.app_user_credentials') IS NOT NULL THEN
      INSERT INTO app_user_credentials (
        app_user_id, organization_id, email_normalized, password_hash,
        email_verified_at, failed_attempts, locked_until, created_at, updated_at, link_id
      )
      SELECT new_id, organization_id, email_normalized, password_hash,
             email_verified_at, failed_attempts, locked_until, created_at, updated_at, r.target_link
        FROM app_user_credentials
       WHERE app_user_id = r.old_id;
    END IF;
  END LOOP;
END $$;

UPDATE app_user_credentials c
   SET link_id = p.link_id
  FROM app_users p
 WHERE c.app_user_id = p.id AND c.link_id IS NULL;

ALTER TABLE app_users ALTER COLUMN link_id SET NOT NULL;
ALTER TABLE app_user_credentials ALTER COLUMN link_id SET NOT NULL;

ALTER TABLE app_user_credentials
  ADD CONSTRAINT app_user_credentials_org_link_email_unique
  UNIQUE (organization_id, link_id, email_normalized);

CREATE UNIQUE INDEX IF NOT EXISTS app_users_org_link_email_uidx
  ON app_users (organization_id, link_id, lower(btrim(email)))
  WHERE btrim(email) <> '';

CREATE INDEX IF NOT EXISTS app_users_org_link_created_idx
  ON app_users (organization_id, link_id, created_at DESC);

CREATE INDEX IF NOT EXISTS app_user_credentials_org_link_email_idx
  ON app_user_credentials (organization_id, link_id, email_normalized);

CREATE INDEX IF NOT EXISTS chat_links_profile_model_idx
  ON chat_links (profile_model_id);

DROP TABLE IF EXISTS _app_user_canonical;
DROP TABLE IF EXISTS _app_user_links;
