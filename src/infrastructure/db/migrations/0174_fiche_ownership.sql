-- Proposed ADR-0196. Existing models/records retain their current semantics.
ALTER TABLE fiche_collectes
  ADD COLUMN ownership_policy text NOT NULL DEFAULT 'shared'
    CHECK (ownership_policy IN ('shared', 'owner'));

-- Non-null is a durable marker of private ownership, including after app_user
-- deletion (app_user_id ON DELETE SET NULL) or model deletion. Never backfill
-- legacy contact associations. The link UUID is deliberately retained.
ALTER TABLE fiches ADD COLUMN owner_link_id uuid;
CREATE INDEX fiches_owner_lookup_idx ON fiches
  (organization_id, owner_link_id, app_user_id, fiche_collecte_id)
  WHERE owner_link_id IS NOT NULL;

-- Initial version: immutable choice, so an old snapshot, concurrent change or
-- export/import cannot silently reclassify existing data.
CREATE FUNCTION enforce_fiche_model_ownership() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.ownership_policy IS DISTINCT FROM OLD.ownership_policy THEN
    RAISE EXCEPTION 'Ownership policy is immutable; create a new model' USING ERRCODE = '23514';
  END IF;
  IF NEW.ownership_policy = 'owner' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.fields) AS field
    WHERE field->>'name' = 'owner_id'
  ) THEN
    RAISE EXCEPTION 'owner_id is a reserved system projection' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.fields) AS field
    JOIN fiche_collectes child ON child.organization_id = NEW.organization_id
      AND child.key = field->>'ficheKey'
    WHERE field->>'type' IN ('fiche', 'tableau_de_fiches')
      AND child.ownership_policy = 'owner'
  ) OR (NEW.ownership_policy = 'owner' AND EXISTS (
    SELECT 1 FROM fiche_collectes parent,
      LATERAL jsonb_array_elements(parent.fields) AS field
    WHERE parent.organization_id = NEW.organization_id
      AND field->>'type' IN ('fiche', 'tableau_de_fiches')
      AND field->>'ficheKey' = NEW.key
  )) THEN
    RAISE EXCEPTION 'Private models must remain root models' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiche_model_ownership_guard
  BEFORE INSERT OR UPDATE OF ownership_policy, fields, key ON fiche_collectes
  FOR EACH ROW EXECUTE FUNCTION enforce_fiche_model_ownership();

CREATE FUNCTION enforce_fiche_ownership() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  policy text;
  owner_id uuid;
  owner_link uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.owner_link_id IS DISTINCT FROM OLD.owner_link_id
       OR (OLD.owner_link_id IS NOT NULL AND (
         NEW.organization_id IS DISTINCT FROM OLD.organization_id
         OR (NEW.app_user_id IS NOT NULL AND NEW.app_user_id IS DISTINCT FROM OLD.app_user_id)
         OR (NEW.fiche_collecte_id IS NOT NULL AND NEW.fiche_collecte_id IS DISTINCT FROM OLD.fiche_collecte_id)
       )) THEN
      RAISE EXCEPTION 'Private ownership is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.fiche_collecte_id IS NOT DISTINCT FROM OLD.fiche_collecte_id THEN
      RETURN NEW;
    END IF;
    -- The FK may detach a deleted model; the persisted private marker survives.
    IF OLD.owner_link_id IS NOT NULL AND NEW.fiche_collecte_id IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.fiche_collecte_id IS NOT NULL THEN
    SELECT ownership_policy INTO policy FROM fiche_collectes
      WHERE id = NEW.fiche_collecte_id AND organization_id = NEW.organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Model outside organization' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.fiche_collecte_id IS NULL AND NEW.fiche_key IS NOT NULL AND EXISTS (
    SELECT 1 FROM fiche_collectes WHERE organization_id = NEW.organization_id
      AND key = NEW.fiche_key AND ownership_policy = 'owner'
  ) AND TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Private model requires a stable model reference' USING ERRCODE = '23514';
  END IF;

  IF policy IS DISTINCT FROM 'owner' THEN
    IF NEW.owner_link_id IS NOT NULL THEN
      RAISE EXCEPTION 'Unexpected private owner marker' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP <> 'INSERT' OR current_setting('app.fiche_access', true) IS DISTINCT FROM 'registered' THEN
    RAISE EXCEPTION 'Authenticated application user required' USING ERRCODE = '42501';
  END IF;

  owner_id := NULLIF(current_setting('app.fiche_app_user_id', true), '')::uuid;
  owner_link := NULLIF(current_setting('app.fiche_link_id', true), '')::uuid;
  IF owner_id IS NULL OR owner_link IS NULL OR NEW.owner_link_id IS NOT NULL
     OR (NEW.app_user_id IS NOT NULL AND NEW.app_user_id <> owner_id)
     OR NOT EXISTS (
       SELECT 1 FROM app_users u
       JOIN app_user_registrations r ON r.app_user_id = u.id
         AND r.organization_id = u.organization_id AND r.link_id = u.link_id
       WHERE u.id = owner_id AND u.organization_id = NEW.organization_id
         AND u.link_id = owner_link AND r.active
         AND (r.expires_at IS NULL OR r.expires_at > now())
     ) THEN
    RAISE EXCEPTION 'Invalid private owner' USING ERRCODE = '42501';
  END IF;
  NEW.app_user_id := owner_id;
  NEW.owner_link_id := owner_link;
  RETURN NEW;
END $$;
CREATE TRIGGER fiche_ownership_guard
  BEFORE INSERT OR UPDATE OF owner_link_id, app_user_id, organization_id, fiche_collecte_id ON fiches
  FOR EACH ROW EXECUTE FUNCTION enforce_fiche_ownership();

-- Restrictive: AND with the existing tenant policy, never OR with it.
CREATE POLICY fiche_owner_isolation ON fiches AS RESTRICTIVE
  USING (
    owner_link_id IS NULL
    OR current_setting('app.fiche_access', true) = 'backoffice'
    OR (
      current_setting('app.fiche_access', true) = 'registered'
      AND owner_link_id = NULLIF(current_setting('app.fiche_link_id', true), '')::uuid
      AND app_user_id = NULLIF(current_setting('app.fiche_app_user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    owner_link_id IS NULL
    OR current_setting('app.fiche_access', true) = 'backoffice'
    OR (
      current_setting('app.fiche_access', true) = 'registered'
      AND owner_link_id = NULLIF(current_setting('app.fiche_link_id', true), '')::uuid
      AND app_user_id = NULLIF(current_setting('app.fiche_app_user_id', true), '')::uuid
    )
  );
