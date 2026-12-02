-- 0110_internal_assistants.sql — assistants internes (ADR-0138)
-- Rôle d'usage, grants nominatifs et contexte d'accès des conversations.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin', 'marketeur', 'lecteur', 'operateur', 'utilisateur_assistant'));

ALTER TABLE organization_members DROP CONSTRAINT IF EXISTS organization_members_role_check;
ALTER TABLE organization_members ADD CONSTRAINT organization_members_role_check
  CHECK (role IN ('admin', 'marketeur', 'lecteur', 'operateur', 'utilisateur_assistant'));

ALTER TABLE organization_invitations DROP CONSTRAINT IF EXISTS organization_invitations_role_check;
ALTER TABLE organization_invitations ADD CONSTRAINT organization_invitations_role_check
  CHECK (role IN ('admin', 'marketeur', 'lecteur', 'operateur', 'utilisateur_assistant'));

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS access_mode text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS internal_user_id uuid REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_access_mode_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_access_mode_check
  CHECK (
    (access_mode = 'public' AND internal_user_id IS NULL)
    OR (access_mode = 'internal' AND internal_user_id IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS conversations_internal_user_idx
  ON conversations (organization_id, internal_user_id)
  WHERE access_mode = 'internal';

CREATE UNIQUE INDEX IF NOT EXISTS conversations_internal_open_uidx
  ON conversations (link_id, internal_user_id)
  WHERE access_mode = 'internal' AND statut = 'en_cours';

CREATE TABLE IF NOT EXISTS chat_link_internal_members (
  organization_id uuid NOT NULL,
  link_id uuid NOT NULL,
  user_id uuid NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (link_id, user_id),
  CONSTRAINT chat_link_internal_members_membership_fk
    FOREIGN KEY (organization_id, user_id)
    REFERENCES organization_members (organization_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT chat_link_internal_members_link_fk
    FOREIGN KEY (link_id, organization_id)
    REFERENCES chat_links (id, organization_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS chat_link_internal_members_user_idx
  ON chat_link_internal_members (organization_id, user_id);

COMMENT ON TABLE chat_link_internal_members IS
  'Utilisateurs nommément autorisés à utiliser un assistant interne (ADR-0138).';
