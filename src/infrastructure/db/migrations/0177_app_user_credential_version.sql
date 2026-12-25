-- ADR-0197 M03 : version des credentials (pas un identifiant utilisable par le client).
-- Les sessions existantes restent valides ; seuls les challenges de connexion
-- en vol sans preuve de version sont invalidés. Déploiement coordonné des nœuds.
ALTER TABLE app_user_credentials
  ADD COLUMN credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version > 0),
  ADD COLUMN password_change_failures integer NOT NULL DEFAULT 0 CHECK (password_change_failures BETWEEN 0 AND 5),
  ADD COLUMN password_change_locked_until timestamptz;
ALTER TABLE app_user_sessions
  ADD COLUMN credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version > 0);
ALTER TABLE app_user_auth_challenges
  ADD COLUMN credential_version integer CHECK (credential_version > 0);

UPDATE app_user_auth_challenges SET consumed_at = clock_timestamp()
  WHERE purpose = 'login_two_factor' AND consumed_at IS NULL;

-- Les vérifications d'email existantes restent utilisables uniquement pour
-- le credential correspondant encore non vérifié (elles ne créent pas de session).
UPDATE app_user_auth_challenges a SET credential_version=c.credential_version
  FROM app_user_credentials c
  WHERE a.purpose='email_verification' AND a.consumed_at IS NULL
    AND a.organization_id=c.organization_id AND a.link_id=c.link_id
    AND a.app_user_id=c.app_user_id AND a.email_normalized=c.email_normalized
    AND c.email_verified_at IS NULL;


-- Toute mutation du hash, y compris via le repository historique, avance
-- la version. Les écritures de session/challenge M03 verrouillent le même
-- credential avant d'insérer. Aucune valeur de hash ancienne n'autorise une
-- nouvelle session une fois le changement validé.
CREATE FUNCTION app_user_bump_credential_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
    NEW.credential_version := OLD.credential_version + 1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_credential_version_before
  BEFORE UPDATE OF password_hash ON app_user_credentials
  FOR EACH ROW EXECUTE FUNCTION app_user_bump_credential_version();

CREATE FUNCTION app_user_revoke_on_credential_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.credential_version IS DISTINCT FROM OLD.credential_version THEN
    UPDATE app_user_sessions SET revoked_at=clock_timestamp()
      WHERE organization_id=OLD.organization_id AND link_id=OLD.link_id
        AND app_user_id=OLD.app_user_id AND revoked_at IS NULL;
    UPDATE app_user_auth_challenges SET consumed_at=clock_timestamp()
      WHERE organization_id=OLD.organization_id AND link_id=OLD.link_id
        AND app_user_id=OLD.app_user_id AND consumed_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_credential_version_after
  AFTER UPDATE ON app_user_credentials
  FOR EACH ROW EXECUTE FUNCTION app_user_revoke_on_credential_version();
