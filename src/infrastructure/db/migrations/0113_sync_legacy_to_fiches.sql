-- 0113_sync_legacy_to_fiches.sql — double écriture legacy → fiches.
-- Les anciens écrans et l'IA continuent d'écrire dans les tables historiques ;
-- les triggers maintiennent les fiches par défaut synchronisées.

CREATE OR REPLACE FUNCTION ensure_default_fiche_models(target_org uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  WITH models(key, label, description, fields, retrieval) AS (
    VALUES
      ('connaissances', 'Connaissances', 'Connaissances internes du mini-RAG.',
       jsonb_build_array(
         jsonb_build_object('name','titre','label','Titre','type','text','required',true),
         jsonb_build_object('name','contenu','label','Contenu','type','textarea','required',true)
       ),
       '{"mode":"index","indexFields":[{"name":"titre","label":"Titre"}],"maxCandidates":40,"maxResults":5}'::jsonb),
      ('photos', 'Photos', 'Photos internes utilisables par les assistants.',
       jsonb_build_array(
         jsonb_build_object('name','libelle','label','Libellé','type','text','required',true),
         jsonb_build_object('name','description','label','Description','type','textarea','required',false),
         jsonb_build_object('name','fichier','label','Photo','type','file','required',true)
       ),
       '{"mode":"index","indexFields":[{"name":"libelle","label":"Libellé"}],"maxCandidates":40,"maxResults":5}'::jsonb),
      ('liens', 'Liens', 'Liens internes utilisables par les assistants.',
       jsonb_build_array(
         jsonb_build_object('name','libelle','label','Libellé','type','text','required',true),
         jsonb_build_object('name','description','label','Description','type','textarea','required',false),
         jsonb_build_object('name','url','label','URL','type','url','required',true)
       ),
       '{"mode":"index","indexFields":[{"name":"libelle","label":"Libellé"}],"maxCandidates":40,"maxResults":5}'::jsonb)
  )
  INSERT INTO fiche_collectes
    (organization_id,key,label,description,intent,fields,render_template,instructions,
     version,retrieval,scope_mode,is_default,locked)
  SELECT target_org,m.key,m.label,m.description,'',m.fields,'','',1,m.retrieval,'global',true,true
    FROM models m
  ON CONFLICT (organization_id,key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION sync_default_models_for_org()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM ensure_default_fiche_models(NEW.id);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organizations_default_fiche_models ON organizations;
CREATE TRIGGER organizations_default_fiche_models
  AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION sync_default_models_for_org();

CREATE OR REPLACE FUNCTION sync_connaissance_fiche()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  model_id uuid;
  model_key text;
  model_label text;
  model_description text;
  model_fields jsonb;
  valid_links uuid[];
  target_id uuid;
  target_scope text;
  target_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM fiches
     WHERE organization_id = OLD.organization_id
       AND legacy_kind = 'connaissance'
       AND legacy_id = OLD.id;
    RETURN OLD;
  END IF;

  PERFORM ensure_default_fiche_models(NEW.organization_id);
  SELECT id,key,label,description,fields
    INTO model_id,model_key,model_label,model_description,model_fields
    FROM fiche_collectes
   WHERE organization_id = NEW.organization_id AND key = 'connaissances';

  valid_links := ARRAY(
    SELECT l.id FROM unnest(NEW.chat_link_ids) AS raw(link_id)
      JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = NEW.organization_id
  );
  target_scope := CASE
    WHEN cardinality(NEW.chat_link_ids) = 0 THEN 'global'
    WHEN cardinality(valid_links) > 0 THEN 'restricted'
    ELSE 'none'
  END;
  target_data := jsonb_build_object('titre', NEW.titre, 'contenu', NEW.contenu);

  INSERT INTO fiches
    (organization_id,created_by,created_at,data,archivee,fiche_key,definition,
     fiche_collecte_id,legacy_id,legacy_kind,scope_mode)
  VALUES
    (NEW.organization_id,NEW.created_by,NEW.created_at,target_data,NOT NEW.actif,
     model_key,jsonb_build_object('key',model_key,'label',model_label,
       'description',model_description,'systemPrompt','','fields',model_fields,
       'statuses','[]'::jsonb,'renderTemplate',''),
     model_id,NEW.id,'connaissance',target_scope)
  ON CONFLICT (organization_id,legacy_kind,legacy_id) WHERE legacy_id IS NOT NULL
  DO UPDATE SET data = EXCLUDED.data, archivee = EXCLUDED.archivee,
                fiche_key = EXCLUDED.fiche_key, definition = EXCLUDED.definition,
                fiche_collecte_id = EXCLUDED.fiche_collecte_id,
                scope_mode = EXCLUDED.scope_mode
  RETURNING id INTO target_id;

  DELETE FROM fiche_chat_links WHERE fiche_id = target_id;
  INSERT INTO fiche_chat_links (fiche_id,chat_link_id,organization_id,created_at)
  SELECT target_id, l.id, NEW.organization_id, NEW.created_at
    FROM unnest(valid_links) AS raw(link_id)
    JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = NEW.organization_id
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS base_connaissances_sync_fiche ON base_connaissances;
CREATE TRIGGER base_connaissances_sync_fiche
  AFTER INSERT OR UPDATE OR DELETE ON base_connaissances
  FOR EACH ROW EXECUTE FUNCTION sync_connaissance_fiche();

CREATE OR REPLACE FUNCTION sync_media_fiche()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  model_id uuid;
  model_key text;
  model_label text;
  model_description text;
  model_fields jsonb;
  target_kind text;
  valid_links uuid[];
  target_id uuid;
  target_scope text;
  target_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM fiches
     WHERE organization_id = OLD.organization_id
       AND legacy_kind IN ('media_photo','media_lien')
       AND legacy_id = OLD.id;
    RETURN OLD;
  END IF;

  PERFORM ensure_default_fiche_models(NEW.organization_id);
  model_key := CASE NEW.type WHEN 'photo' THEN 'photos' ELSE 'liens' END;
  target_kind := CASE NEW.type WHEN 'photo' THEN 'media_photo' ELSE 'media_lien' END;
  SELECT id,key,label,description,fields
    INTO model_id,model_key,model_label,model_description,model_fields
    FROM fiche_collectes
   WHERE organization_id = NEW.organization_id AND key = model_key;

  valid_links := ARRAY(
    SELECT l.id FROM unnest(NEW.chat_link_ids) AS raw(link_id)
      JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = NEW.organization_id
  );
  target_scope := CASE
    WHEN cardinality(NEW.chat_link_ids) = 0 THEN 'global'
    WHEN cardinality(valid_links) > 0 THEN 'restricted'
    ELSE 'none'
  END;
  target_data := CASE NEW.type
    WHEN 'photo' THEN jsonb_build_object('libelle',NEW.libelle,'description',NEW.description,
      'fichier',NEW.fichier,'mime',NEW.mime,'sizeBytes',NEW.size_bytes)
    ELSE jsonb_build_object('libelle',NEW.libelle,'description',NEW.description,'url',NEW.url)
  END;

  INSERT INTO fiches
    (organization_id,created_by,created_at,data,archivee,fiche_key,definition,
     fiche_collecte_id,legacy_id,legacy_kind,scope_mode)
  VALUES
    (NEW.organization_id,NEW.created_by,NEW.created_at,target_data,NOT NEW.actif,
     model_key,jsonb_build_object('key',model_key,'label',model_label,
       'description',model_description,'systemPrompt','','fields',model_fields,
       'statuses','[]'::jsonb,'renderTemplate',''),
     model_id,NEW.id,target_kind,target_scope)
  ON CONFLICT (organization_id,legacy_kind,legacy_id) WHERE legacy_id IS NOT NULL
  DO UPDATE SET data = EXCLUDED.data, archivee = EXCLUDED.archivee,
                fiche_key = EXCLUDED.fiche_key, definition = EXCLUDED.definition,
                fiche_collecte_id = EXCLUDED.fiche_collecte_id,
                scope_mode = EXCLUDED.scope_mode
  RETURNING id INTO target_id;

  DELETE FROM fiche_chat_links WHERE fiche_id = target_id;
  INSERT INTO fiche_chat_links (fiche_id,chat_link_id,organization_id,created_at)
  SELECT target_id, l.id, NEW.organization_id, NEW.created_at
    FROM unnest(valid_links) AS raw(link_id)
    JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = NEW.organization_id
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS medias_sync_fiche ON medias;
CREATE TRIGGER medias_sync_fiche
  AFTER INSERT OR UPDATE OR DELETE ON medias
  FOR EACH ROW EXECUTE FUNCTION sync_media_fiche();

CREATE OR REPLACE FUNCTION sync_connaissance_category_fiche()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM fiche_categories fc
     USING fiches f
     WHERE fc.fiche_id = f.id
       AND f.legacy_kind = 'connaissance'
       AND f.legacy_id = OLD.connaissance_id
       AND fc.category_id = OLD.category_id;
    RETURN OLD;
  END IF;
  INSERT INTO fiche_categories (fiche_id,category_id)
  SELECT f.id, NEW.category_id FROM fiches f
   WHERE f.legacy_kind = 'connaissance' AND f.legacy_id = NEW.connaissance_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS connaissance_categories_sync_fiche ON connaissance_categories;
CREATE TRIGGER connaissance_categories_sync_fiche
  AFTER INSERT OR DELETE ON connaissance_categories
  FOR EACH ROW EXECUTE FUNCTION sync_connaissance_category_fiche();

CREATE OR REPLACE FUNCTION sync_media_category_fiche()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM fiche_categories fc
     USING fiches f
     WHERE fc.fiche_id = f.id
       AND f.legacy_kind IN ('media_photo','media_lien')
       AND f.legacy_id = OLD.media_id
       AND fc.category_id = OLD.category_id;
    RETURN OLD;
  END IF;
  INSERT INTO fiche_categories (fiche_id,category_id)
  SELECT f.id, NEW.category_id FROM fiches f
   WHERE f.legacy_kind IN ('media_photo','media_lien') AND f.legacy_id = NEW.media_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS media_categories_sync_fiche ON media_categories;
CREATE TRIGGER media_categories_sync_fiche
  AFTER INSERT OR DELETE ON media_categories
  FOR EACH ROW EXECUTE FUNCTION sync_media_category_fiche();
