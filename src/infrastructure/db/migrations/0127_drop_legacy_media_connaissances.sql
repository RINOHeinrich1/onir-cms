-- ADR 0171 : purge finale du stockage legacy après backfill fiches.
-- Les données legacy sont backfillées par 0111 avant cette migration.

DROP TRIGGER IF EXISTS organizations_default_fiche_models ON organizations;
DROP TRIGGER IF EXISTS base_connaissances_sync_fiche ON base_connaissances;
DROP TRIGGER IF EXISTS medias_sync_fiche ON medias;
DROP TRIGGER IF EXISTS connaissance_categories_sync_fiche ON connaissance_categories;
DROP TRIGGER IF EXISTS media_categories_sync_fiche ON media_categories;

DROP FUNCTION IF EXISTS sync_default_models_for_org();
DROP FUNCTION IF EXISTS sync_connaissance_fiche();
DROP FUNCTION IF EXISTS sync_media_fiche();
DROP FUNCTION IF EXISTS sync_connaissance_category_fiche();
DROP FUNCTION IF EXISTS sync_media_category_fiche();
DROP FUNCTION IF EXISTS ensure_default_fiche_models(uuid);

DROP TABLE IF EXISTS fiche_categories CASCADE;
DROP TABLE IF EXISTS link_categories CASCADE;
DROP TABLE IF EXISTS media_categories CASCADE;
DROP TABLE IF EXISTS connaissance_categories CASCADE;
DROP TABLE IF EXISTS categories CASCADE;
DROP TABLE IF EXISTS base_connaissances CASCADE;
DROP TABLE IF EXISTS medias CASCADE;
