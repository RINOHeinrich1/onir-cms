-- Conserve le provisioning des modèles par défaut après la purge legacy.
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

