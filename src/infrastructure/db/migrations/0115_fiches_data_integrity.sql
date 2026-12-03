-- 0115_fiches_data_integrity.sql — compatibilité des identifiants de portée et
-- unicités des fiches de données. Les tables legacy restent en place (staged).

ALTER TABLE fiches
  ADD COLUMN IF NOT EXISTS chat_link_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

UPDATE fiches f
   SET chat_link_ids = scoped.ids
  FROM (
    SELECT fiche_id, array_agg(chat_link_id ORDER BY created_at) AS ids
      FROM fiche_chat_links
     GROUP BY fiche_id
  ) scoped
 WHERE scoped.fiche_id = f.id
   AND cardinality(f.chat_link_ids) = 0;

CREATE UNIQUE INDEX IF NOT EXISTS fiches_connaissance_titre_uidx
  ON fiches (organization_id, lower(data->>'titre'))
  WHERE fiche_key = 'connaissances';

CREATE UNIQUE INDEX IF NOT EXISTS fiches_media_libelle_uidx
  ON fiches (organization_id, fiche_key, lower(data->>'libelle'))
  WHERE fiche_key IN ('photos', 'liens');

CREATE INDEX IF NOT EXISTS fiches_chat_link_ids_idx
  ON fiches USING gin (chat_link_ids);
