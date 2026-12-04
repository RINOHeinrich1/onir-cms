-- 0116_backfill_fiche_model_links.sql — rattache les fiches historiques à leur
-- modèle lorsque la clé de fiche correspond à un modèle de l'organisation.

UPDATE fiches f
   SET fiche_collecte_id = m.id
  FROM fiche_collectes m
 WHERE f.organization_id = m.organization_id
   AND f.fiche_collecte_id IS NULL
   AND f.fiche_key = m.key;
