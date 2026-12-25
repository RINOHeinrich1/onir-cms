-- ADR-0197 M04. Additive preference, independent from the link policy.
ALTER TABLE app_user_credentials
  ADD COLUMN personal_two_factor boolean NOT NULL DEFAULT false;

-- Account-security challenges are not login or email-verification challenges.
ALTER TABLE app_user_auth_challenges DROP CONSTRAINT app_user_auth_challenges_purpose_check;
ALTER TABLE app_user_auth_challenges
  ADD COLUMN account_session_id uuid REFERENCES app_user_sessions(id) ON DELETE CASCADE,
  ADD COLUMN delivery_confirmed boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT app_user_auth_challenges_purpose_check
    CHECK (purpose IN ('email_verification','login_two_factor','account_two_factor_enable','account_two_factor_disable')),
  ADD CONSTRAINT app_user_auth_challenges_account_scope_check
    CHECK ((purpose IN ('account_two_factor_enable','account_two_factor_disable')
      AND account_session_id IS NOT NULL AND app_user_id IS NOT NULL AND credential_version IS NOT NULL)
      OR (purpose IN ('email_verification','login_two_factor') AND account_session_id IS NULL));
CREATE INDEX app_user_auth_challenges_account_issued_idx
  ON app_user_auth_challenges(organization_id,link_id,app_user_id,created_at DESC);

-- Reuse the 0177 atomic revocation trigger for personal security changes.
CREATE OR REPLACE FUNCTION app_user_bump_credential_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.password_hash IS DISTINCT FROM OLD.password_hash
      OR NEW.personal_two_factor IS DISTINCT FROM OLD.personal_two_factor THEN
    NEW.credential_version := OLD.credential_version + 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER app_user_credential_version_before ON app_user_credentials;
CREATE TRIGGER app_user_credential_version_before
  BEFORE UPDATE OF password_hash,personal_two_factor ON app_user_credentials
  FOR EACH ROW EXECUTE FUNCTION app_user_bump_credential_version();

-- The project policy is applied at commit, across all nodes. Issuers take
-- a SHARE lock on the link before the credential lock; this UPDATE owns
-- the conflicting row lock. Incrementing the epoch invalidates in-flight proofs.
CREATE FUNCTION app_user_revoke_on_required_two_factor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.registration_two_factor_required AND NOT OLD.registration_two_factor_required THEN
    UPDATE app_user_credentials SET credential_version=credential_version+1,updated_at=clock_timestamp()
      WHERE organization_id=NEW.organization_id AND link_id=NEW.id AND email_verified_at IS NOT NULL;
    UPDATE app_user_sessions SET revoked_at=clock_timestamp()
      WHERE organization_id=NEW.organization_id AND link_id=NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_required_two_factor_after
  AFTER UPDATE OF registration_two_factor_required ON chat_links
  FOR EACH ROW EXECUTE FUNCTION app_user_revoke_on_required_two_factor();

-- Before M04, mandatory links could issue password-only sessions when SMTP
-- was missing. No reliable MFA marker exists on those sessions. One-time
-- narrowly scoped invalidation on rollout; no impact on optional links.
UPDATE app_user_credentials c SET credential_version=c.credential_version+1,updated_at=clock_timestamp()
  FROM chat_links l WHERE l.id=c.link_id AND l.organization_id=c.organization_id
    AND l.registration_two_factor_required AND c.email_verified_at IS NOT NULL;
UPDATE app_user_sessions s SET revoked_at=clock_timestamp()
  FROM chat_links l WHERE l.id=s.link_id AND l.organization_id=s.organization_id
    AND l.registration_two_factor_required AND s.revoked_at IS NULL;
