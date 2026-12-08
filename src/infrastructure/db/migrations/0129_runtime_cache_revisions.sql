-- Révisions transactionnelles des deux représentations runtime mutables.
-- La clé versionnée rend un remplissage tardif ou une invalidation Pub/Sub
-- perdue inoffensifs pour les lectures qui commencent après le COMMIT.
-- Les UUID sont des jetons d'égalité, pas des versions métier ni des curseurs.
CREATE TABLE runtime_cache_revisions (
  namespace text NOT NULL CHECK (namespace IN ('model-meta', 'link-config')),
  organization_id uuid NOT NULL,
  scope_id uuid NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (namespace, organization_id, scope_id)
);

-- Pas de FK : les triggers doivent pouvoir enregistrer les suppressions en
-- cascade. Les entrées résiduelles sont des tombstones sans contenu métier.
CREATE FUNCTION bump_runtime_cache_revision(target_namespace text, target_org uuid, target_scope uuid)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO runtime_cache_revisions (namespace, organization_id, scope_id)
  VALUES (target_namespace, target_org, target_scope)
  ON CONFLICT (namespace, organization_id, scope_id)
  DO UPDATE SET revision = gen_random_uuid();
$$;

CREATE FUNCTION sync_runtime_model_cache_revision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM bump_runtime_cache_revision('model-meta', OLD.organization_id, OLD.organization_id);
  ELSE
    IF TG_OP = 'UPDATE' THEN
      IF OLD.organization_id IS DISTINCT FROM NEW.organization_id THEN
        PERFORM bump_runtime_cache_revision('model-meta', OLD.organization_id, OLD.organization_id);
      END IF;
    END IF;
    PERFORM bump_runtime_cache_revision('model-meta', NEW.organization_id, NEW.organization_id);
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION sync_runtime_link_cache_revision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM bump_runtime_cache_revision('link-config', OLD.organization_id, OLD.chat_link_id);
  ELSE
    IF TG_OP = 'UPDATE' THEN
      IF (OLD.organization_id, OLD.chat_link_id) IS DISTINCT FROM (NEW.organization_id, NEW.chat_link_id) THEN
        PERFORM bump_runtime_cache_revision('link-config', OLD.organization_id, OLD.chat_link_id);
      END IF;
    END IF;
    PERFORM bump_runtime_cache_revision('link-config', NEW.organization_id, NEW.chat_link_id);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER fiche_collectes_runtime_cache_revision
AFTER INSERT OR UPDATE OR DELETE ON fiche_collectes
FOR EACH ROW EXECUTE FUNCTION sync_runtime_model_cache_revision();

CREATE TRIGGER chatbot_configs_runtime_cache_revision
AFTER INSERT OR UPDATE OR DELETE ON chatbot_configs
FOR EACH ROW EXECUTE FUNCTION sync_runtime_link_cache_revision();

-- TRUNCATE ne déclenche pas les triggers ligne. Une révision absente
-- interdit toute lecture/écriture du cache ; une recréation reçoit un UUID neuf.
CREATE FUNCTION clear_runtime_cache_revisions_on_truncate()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM runtime_cache_revisions WHERE namespace = TG_ARGV[0];
  RETURN NULL;
END $$;

CREATE TRIGGER fiche_collectes_runtime_cache_truncate
AFTER TRUNCATE ON fiche_collectes
FOR EACH STATEMENT EXECUTE FUNCTION clear_runtime_cache_revisions_on_truncate('model-meta');

CREATE TRIGGER chatbot_configs_runtime_cache_truncate
AFTER TRUNCATE ON chatbot_configs
FOR EACH STATEMENT EXECUTE FUNCTION clear_runtime_cache_revisions_on_truncate('link-config');

-- Les triggers sont installés avant le bootstrap des scopes existants.
INSERT INTO runtime_cache_revisions (namespace, organization_id, scope_id)
SELECT 'model-meta', id, id FROM organizations
ON CONFLICT DO NOTHING;

INSERT INTO runtime_cache_revisions (namespace, organization_id, scope_id)
SELECT 'link-config', organization_id, id FROM chat_links
ON CONFLICT DO NOTHING;
