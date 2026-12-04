#!/usr/bin/env node
/** Vérification de cohérence legacy ↔ fiches avant nettoyage (lot 6). */
import pg from "pg";

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
async function rows(sql) {
  return (await pool.query(sql)).rows;
}
function table(headers, data) {
  if (data.length === 0) return "_Aucune donnée._";
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...data.map((row) => `| ${headers.map((key) => String(row[key] ?? "")).join(" | ")} |`),
  ].join("\n");
}
try {
  const models = await rows(`
    SELECT organization_id::text, count(*)::int AS modeles,
           count(*) FILTER (WHERE key='connaissances' AND locked)::int AS connaissances,
           count(*) FILTER (WHERE key='photos' AND locked)::int AS photos,
           count(*) FILTER (WHERE key='liens' AND locked)::int AS liens
      FROM fiche_collectes WHERE is_default GROUP BY 1 ORDER BY 1
  `);
  const legacyVsFiches = await rows(`
    SELECT 'connaissances' AS kind,
           (SELECT count(*) FROM base_connaissances)::int AS legacy,
           (SELECT count(*) FROM fiches WHERE legacy_kind='connaissance')::int AS fiches,
           (SELECT count(*) FROM fiches f WHERE legacy_kind='connaissance' AND NOT EXISTS (SELECT 1 FROM base_connaissances b WHERE b.id=f.legacy_id))::int AS fiches_sans_source
    UNION ALL
    SELECT 'medias',
           (SELECT count(*) FROM medias)::int,
           (SELECT count(*) FROM fiches WHERE legacy_kind IN ('media_photo','media_lien'))::int,
           (SELECT count(*) FROM fiches f WHERE legacy_kind IN ('media_photo','media_lien') AND NOT EXISTS (SELECT 1 FROM medias m WHERE m.id=f.legacy_id))::int
  `);
  const missing = await rows(`
    SELECT 'connaissances' AS kind, count(*)::int AS legacy_sans_fiche
      FROM base_connaissances b
     WHERE NOT EXISTS (SELECT 1 FROM fiches f WHERE f.legacy_kind='connaissance' AND f.legacy_id=b.id)
    UNION ALL
    SELECT 'medias', count(*)::int
      FROM medias m
     WHERE NOT EXISTS (SELECT 1 FROM fiches f WHERE f.legacy_kind IN ('media_photo','media_lien') AND f.legacy_id=m.id)
  `);
  const orphanScopes = await rows(`
    SELECT 'connaissances' AS kind, count(*)::int AS orphelins
      FROM base_connaissances b
      CROSS JOIN LATERAL unnest(b.chat_link_ids) AS raw(link_id)
     WHERE NOT EXISTS (SELECT 1 FROM chat_links l WHERE l.id=raw.link_id AND l.organization_id=b.organization_id)
    UNION ALL
    SELECT 'medias', count(*)::int
      FROM medias m
      CROSS JOIN LATERAL unnest(m.chat_link_ids) AS raw(link_id)
     WHERE NOT EXISTS (SELECT 1 FROM chat_links l WHERE l.id=raw.link_id AND l.organization_id=m.organization_id)
  `);
  const categories = await rows(`
    SELECT 'connaissances' AS kind, count(*)::int AS legacy,
           (SELECT count(*) FROM fiche_categories fc JOIN fiches f ON f.id=fc.fiche_id WHERE f.legacy_kind='connaissance')::int AS fiches
      FROM connaissance_categories
    UNION ALL
    SELECT 'medias', count(*)::int,
           (SELECT count(*) FROM fiche_categories fc JOIN fiches f ON f.id=fc.fiche_id WHERE f.legacy_kind IN ('media_photo','media_lien'))::int
      FROM media_categories
  `);
  console.log(`# Vérification unification fiches — ${new Date().toISOString().slice(0, 10)}

## Modèles par défaut

${table(["organization_id", "modeles", "connaissances", "photos", "liens"], models)}

## Legacy ↔ fiches

${table(["kind", "legacy", "fiches", "fiches_sans_source"], legacyVsFiches)}

## Legacy sans fiche

${table(["kind", "legacy_sans_fiche"], missing)}

## Portées orphelines

${table(["kind", "orphelins"], orphanScopes)}

## Catégories

${table(["kind", "legacy", "fiches"], categories)}

## Verdict

${missing.every((row) => Number(row.legacy_sans_fiche) === 0) && orphanScopes.every((row) => Number(row.orphelins) === 0) ? "**Aligné : la suppression des tables legacy peut être planifiée après validation fonctionnelle.**" : "**Non aligné : ne pas supprimer les tables legacy.**"}
`);
} finally {
  await pool.end();
}
