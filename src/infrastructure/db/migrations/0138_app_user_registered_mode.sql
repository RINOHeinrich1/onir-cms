-- 0138_app_user_registered_mode.sql
-- Mode d'identification « utilisateur inscrit » (ADR-0177).
-- Additif : aucune donnée existante n'est transformée en compte connectable.

ALTER TABLE chat_links
  ADD COLUMN IF NOT EXISTS registration_requires_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS registration_two_factor_required boolean NOT NULL DEFAULT false;

ALTER TABLE chat_links DROP CONSTRAINT IF EXISTS chat_links_identification_mode_check;
ALTER TABLE chat_links ADD CONSTRAINT chat_links_identification_mode_check
  CHECK (identification_mode IN ('contact', 'anonymous', 'otp', 'internal', 'registered'));

ALTER TABLE chat_link_channels DROP CONSTRAINT IF EXISTS chat_link_channels_identification_mode_check;
ALTER TABLE chat_link_channels ADD CONSTRAINT chat_link_channels_identification_mode_check
  CHECK (identification_mode IN ('contact', 'anonymous', 'otp', 'internal', 'registered'));

ALTER TABLE chat_link_channels DROP CONSTRAINT IF EXISTS chat_link_channels_registered_page_only;
ALTER TABLE chat_link_channels ADD CONSTRAINT chat_link_channels_registered_page_only
  CHECK (identification_mode <> 'registered' OR channel = 'page');

CREATE TABLE IF NOT EXISTS app_user_credentials (
  app_user_id uuid PRIMARY KEY REFERENCES app_users (id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  email_normalized text NOT NULL,
  password_hash text NOT NULL,
  email_verified_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_user_credentials_email_normalized_check
    CHECK (email_normalized = lower(btrim(email_normalized)) AND email_normalized <> ''),
  CONSTRAINT app_user_credentials_email_unique UNIQUE (organization_id, email_normalized)
);

CREATE INDEX IF NOT EXISTS app_user_credentials_org_email_idx
  ON app_user_credentials (organization_id, email_normalized);

CREATE TABLE IF NOT EXISTS app_user_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  app_user_id uuid NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
  link_id uuid NOT NULL REFERENCES chat_links (id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  registered_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  deactivated_at timestamptz,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'self_signup'
    CHECK (source IN ('self_signup', 'admin', 'invitation', 'import')),
  CONSTRAINT app_user_registrations_link_user_unique UNIQUE (link_id, app_user_id)
);

CREATE INDEX IF NOT EXISTS app_user_registrations_org_link_idx
  ON app_user_registrations (organization_id, link_id);
CREATE INDEX IF NOT EXISTS app_user_registrations_user_idx
  ON app_user_registrations (app_user_id);
CREATE INDEX IF NOT EXISTS app_user_registrations_link_active_idx
  ON app_user_registrations (link_id, active, expires_at);

CREATE TABLE IF NOT EXISTS app_user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  app_user_id uuid NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
  link_id uuid NOT NULL REFERENCES chat_links (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS app_user_sessions_user_link_idx
  ON app_user_sessions (app_user_id, link_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS app_user_sessions_link_idx
  ON app_user_sessions (link_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS app_user_auth_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  app_user_id uuid REFERENCES app_users (id) ON DELETE CASCADE,
  link_id uuid NOT NULL REFERENCES chat_links (id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('email_verification', 'login_two_factor')),
  email_normalized text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  consumed_at timestamptz,
  ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_user_auth_challenges_link_email_idx
  ON app_user_auth_challenges (link_id, email_normalized, created_at DESC);
CREATE INDEX IF NOT EXISTS app_user_auth_challenges_expires_idx
  ON app_user_auth_challenges (expires_at);
