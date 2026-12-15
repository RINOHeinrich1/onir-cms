-- 0137_rename_prospects_to_app_users.sql
-- Renommage structurel : prospects -> app_users, prospect_id -> app_user_id.
-- Aucune modification fonctionnelle : uniquement tables, colonnes, contraintes,
-- index et scopes de clés API historiques.

ALTER TABLE prospects RENAME TO app_users;

ALTER TABLE chat_links RENAME COLUMN prospect_id TO app_user_id;
ALTER TABLE conversations RENAME COLUMN prospect_id TO app_user_id;
ALTER TABLE fiches RENAME COLUMN prospect_id TO app_user_id;

-- Contraintes de la table app_users
ALTER TABLE app_users RENAME CONSTRAINT prospects_pkey TO app_users_pkey;
ALTER TABLE app_users RENAME CONSTRAINT prospects_org_id_uidx TO app_users_org_id_uidx;
ALTER TABLE app_users RENAME CONSTRAINT prospects_created_by_fkey TO app_users_created_by_fkey;
ALTER TABLE app_users RENAME CONSTRAINT prospects_link_id_fkey TO app_users_link_id_fkey;
ALTER TABLE app_users RENAME CONSTRAINT prospects_organization_fk TO app_users_organization_fk;
ALTER TABLE app_users RENAME CONSTRAINT prospects_nature_check TO app_users_nature_check;
ALTER TABLE app_users RENAME CONSTRAINT prospects_origine_check TO app_users_origine_check;

-- Contraintes des tables porteuses
ALTER TABLE chat_links RENAME CONSTRAINT chat_links_prospect_id_fkey TO chat_links_app_user_id_fkey;
ALTER TABLE chat_links RENAME CONSTRAINT chat_links_org_prospect_fk TO chat_links_org_app_user_fk;
ALTER TABLE conversations RENAME CONSTRAINT conversations_prospect_id_fkey TO conversations_app_user_id_fkey;
ALTER TABLE fiches RENAME CONSTRAINT fiches_prospect_id_fkey TO fiches_app_user_id_fkey;
ALTER TABLE fiches RENAME CONSTRAINT fiches_org_prospect_fk TO fiches_org_app_user_fk;

-- Index autonomes
ALTER INDEX prospects_email_idx RENAME TO app_users_email_idx;
ALTER INDEX prospects_created_by_idx RENAME TO app_users_created_by_idx;
ALTER INDEX prospects_link_id_idx RENAME TO app_users_link_id_idx;
ALTER INDEX prospects_org_created_idx RENAME TO app_users_org_created_idx;
ALTER INDEX prospects_org_expand_idx RENAME TO app_users_org_expand_idx;
ALTER INDEX chat_links_prospect_id_idx RENAME TO chat_links_app_user_id_idx;
ALTER INDEX conversations_prospect_id_idx RENAME TO conversations_app_user_id_idx;
ALTER INDEX fiches_prospect_id_idx RENAME TO fiches_app_user_id_idx;

-- Scopes persistés des clés API
UPDATE api_keys
   SET scopes = array_replace(scopes, 'prospects:read', 'app_users:read')
 WHERE 'prospects:read' = ANY (scopes);
UPDATE api_keys
   SET scopes = array_replace(scopes, 'prospects:write', 'app_users:write')
 WHERE 'prospects:write' = ANY (scopes);

COMMENT ON TABLE app_users IS
  'Utilisateurs finaux des applications IA (ancienne table prospects).';
