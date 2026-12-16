-- 0142_app_users_link_cascade.sql
-- ADR-0180 : supprimer une application supprime ses profils utilisateurs.
ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_link_id_fkey;
ALTER TABLE app_users
  ADD CONSTRAINT app_users_link_id_fkey
  FOREIGN KEY (link_id) REFERENCES chat_links (id) ON DELETE CASCADE;
