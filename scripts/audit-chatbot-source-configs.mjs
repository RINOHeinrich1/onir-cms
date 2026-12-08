#!/usr/bin/env node
/** Read-only inventory on a restored/preproduction database. No snapshots are mutated. */
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const { rows } = await pool.query(`
    WITH classified AS (
      SELECT c.id, c.organization_id, c.chat_link_id, c.version,
             c.id = l.current_config_id AS pointer_current,
             c.version = max(c.version) OVER (PARTITION BY c.organization_id, c.chat_link_id) AS max_current,
             CASE
               WHEN jsonb_typeof(c.information_sources->'dataSources'->'models') = 'object' THEN 'unified'
               WHEN c.information_sources IS NULL THEN 'legacy_no_mission_sources'
               WHEN c.information_sources->'fiches'->>'enabled' = 'true'
                 OR c.search_tool->>'enabled' = 'true' THEN 'legacy_search_tool'
               ELSE 'legacy_knowledge_media'
             END AS source_format,
             EXISTS (SELECT 1 FROM conversations v WHERE v.config_id = c.id AND v.organization_id = c.organization_id) AS used_by_conversation
        FROM chatbot_configs c
        JOIN chat_links l ON l.id = c.chat_link_id AND l.organization_id = c.organization_id
    )
    SELECT source_format, count(*)::int AS snapshots,
           count(*) FILTER (WHERE pointer_current OR max_current)::int AS current_snapshots,
           count(*) FILTER (WHERE used_by_conversation)::int AS referenced_snapshots
      FROM classified GROUP BY source_format ORDER BY source_format
  `);
  console.log(JSON.stringify(rows, null, 2));
} finally {
  await pool.end();
}
