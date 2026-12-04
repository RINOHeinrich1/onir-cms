-- 0112_cleanup_orphan_scope_ids.sql — supprime les chat_link_ids orphelins
-- des tables legacy connaissances et médias. Aucun accès effectif n'est perdu :
-- ces identifiants ne correspondent déjà plus à un chatbot de l'organisation.

UPDATE base_connaissances b
   SET chat_link_ids = COALESCE((
     SELECT array_agg(DISTINCT l.id ORDER BY l.id)
       FROM unnest(b.chat_link_ids) AS raw(link_id)
       JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = b.organization_id
   ), '{}'::uuid[])
 WHERE EXISTS (
   SELECT 1
     FROM unnest(b.chat_link_ids) AS raw(link_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM chat_links l
       WHERE l.id = raw.link_id AND l.organization_id = b.organization_id
    )
 );

UPDATE medias m
   SET chat_link_ids = COALESCE((
     SELECT array_agg(DISTINCT l.id ORDER BY l.id)
       FROM unnest(m.chat_link_ids) AS raw(link_id)
       JOIN chat_links l ON l.id = raw.link_id AND l.organization_id = m.organization_id
   ), '{}'::uuid[])
 WHERE EXISTS (
   SELECT 1
     FROM unnest(m.chat_link_ids) AS raw(link_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM chat_links l
       WHERE l.id = raw.link_id AND l.organization_id = m.organization_id
    )
 );
