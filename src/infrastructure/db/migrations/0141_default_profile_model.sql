-- 0141_default_profile_model.sql
-- Modèle de fiche « Profil utilisateur » prêt à l'emploi pour le mode
-- Utilisateur inscrit (ADR-0180). Non verrouillé : l'admin peut le renommer,
-- l'adapter ou le dupliquer pour une autre application.

CREATE OR REPLACE FUNCTION ensure_default_profile_model(target_org uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO fiche_collectes
    (organization_id, key, label, description, intent, fields, statuses, render_template, instructions,
     version, retrieval, scope_mode, is_default, locked)
  VALUES (
    target_org,
    'profil-utilisateur',
    'Profil utilisateur',
    'Modèle de profil par défaut pour les applications avec utilisateurs inscrits.',
    '',
    jsonb_build_array(
      jsonb_build_object('name','nom','label','Nom','type','text','required',true),
      jsonb_build_object('name','prenom','label','Prénom','type','text','required',false),
      jsonb_build_object('name','telephone','label','Téléphone','type','text','required',false),
      jsonb_build_object('name','entreprise','label','Entreprise','type','text','required',false),
      jsonb_build_object('name','fonction','label','Fonction','type','text','required',false),
      jsonb_build_object('name','ville','label','Ville','type','text','required',false),
      jsonb_build_object('name','notes','label','Notes','type','textarea','required',false)
    ),
    jsonb_build_array(
      jsonb_build_object('key','cree','label','Créé','order',1,'isDefault',true),
      jsonb_build_object('key','qualifie','label','Qualifié','order',2,'isDefault',false)
    ),
    '# {{nom}} {{prenom}}\n\n{{telephone}}\n\n{{entreprise}}\n\n{{fonction}}\n\n{{ville}}\n\n{{notes}}',
    '',
    1,
    '{"mode":"search","indexFields":[]}'::jsonb,
    'global',
    false,
    false
  )
  ON CONFLICT (organization_id, key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION sync_default_profile_model_for_org()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM ensure_default_profile_model(NEW.id);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organizations_default_profile_model ON organizations;
CREATE TRIGGER organizations_default_profile_model
  AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION sync_default_profile_model_for_org();

SELECT ensure_default_profile_model(id) FROM organizations;
