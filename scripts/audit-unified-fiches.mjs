#!/usr/bin/env node
/**
 * Audit lecture seule avant migration connaissances / médias / liens vers les fiches.
 * Usage : node --env-file=/tmp/opencode/preprod-local.env scripts/audit-unified-fiches.mjs
 */
import pg from "pg";

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });

async function rows(sql) {
  const result = await pool.query(sql);
  return result.rows;
}

function table(headers, data) {
  if (data.length === 0) return "_Aucune donnée._";
  const head = `| ${headers.join(" | ")} |`;
  const sep = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = data.map((row) => `| ${headers.map((key) => String(row[key] ?? "")).join(" | ")} |`);
  return [head, sep, ...body].join("\n");
}

try {
  const totals = await rows(`
    SELECT 'organisations' AS metric, count(*)::int AS value FROM organizations
    UNION ALL SELECT 'connaissances', count(*)::int FROM base_connaissances
    UNION ALL SELECT 'medias', count(*)::int FROM medias
    UNION ALL SELECT 'fiches', count(*)::int FROM fiches
    UNION ALL SELECT 'chatbots', count(*)::int FROM chat_links
    UNION ALL SELECT 'configurations', count(*)::int FROM chatbot_configs
  `);

  const scopes = await rows(`
    SELECT 'connaissances' AS kind, organization_id::text,
           count(*)::int AS total,
           count(*) FILTER (WHERE cardinality(chat_link_ids) = 0)::int AS globales,
           count(*) FILTER (WHERE cardinality(chat_link_ids) > 0)::int AS scopees,
           coalesce(max(cardinality(chat_link_ids)), 0)::int AS max_liens_par_element
      FROM base_connaissances GROUP BY 1, 2
    UNION ALL
    SELECT 'medias', organization_id::text, count(*)::int,
           count(*) FILTER (WHERE cardinality(chat_link_ids) = 0)::int,
           count(*) FILTER (WHERE cardinality(chat_link_ids) > 0)::int,
           coalesce(max(cardinality(chat_link_ids)), 0)::int
      FROM medias GROUP BY 1, 2
    ORDER BY 1, 2
  `);

  const invalidScopes = await rows(`
    SELECT kind, organization_id::text, count(*)::int AS references_orphelines
      FROM (
        SELECT 'connaissances' AS kind, organization_id, unnest(chat_link_ids) AS link_id
          FROM base_connaissances
        UNION ALL
        SELECT 'medias', organization_id, unnest(chat_link_ids)
          FROM medias
      ) scope
     WHERE link_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM chat_links l
          WHERE l.id = scope.link_id AND l.organization_id = scope.organization_id
       )
     GROUP BY 1, 2
  `);

  const duplicates = await rows(`
    SELECT 'connaissances' AS kind, organization_id::text, lower(titre) AS value, count(*)::int AS occurrences
      FROM base_connaissances GROUP BY 1, 2, 3 HAVING count(*) > 1
    UNION ALL
    SELECT 'medias', organization_id::text, type || ':' || lower(libelle), count(*)::int
      FROM medias GROUP BY 1, 2, 3 HAVING count(*) > 1
    ORDER BY 1, 2, 3
  `);

  const categories = await rows(`
    SELECT 'media' AS kind, count(*)::int AS associations, count(DISTINCT category_id)::int AS categories
      FROM media_categories
    UNION ALL SELECT 'connaissance', count(*)::int, count(DISTINCT category_id)::int FROM connaissance_categories
    UNION ALL SELECT 'lien', count(*)::int, count(DISTINCT category_id)::int FROM link_categories
  `);

  const media = await rows(`
    SELECT type,
           count(*)::int AS total,
           count(*) FILTER (WHERE actif)::int AS actifs,
           count(*) FILTER (WHERE fichier IS NULL AND type = 'photo')::int AS photos_sans_fichier,
           count(*) FILTER (WHERE url IS NULL AND type = 'lien')::int AS liens_sans_url,
           coalesce(sum(size_bytes), 0)::bigint AS octets_stockes
      FROM medias GROUP BY type ORDER BY type
  `);

  const configs = await rows(`
    SELECT organization_id::text,
           count(*)::int AS configurations,
           count(*) FILTER (WHERE jsonb_array_length(coalesce(data_selection->'connaissanceIds', '[]'::jsonb)) > 0)::int AS avec_connaissances_selectionnees,
           count(*) FILTER (WHERE jsonb_array_length(coalesce(data_selection->'mediaIds', '[]'::jsonb)) > 0)::int AS avec_medias_selectionnes,
           count(*) FILTER (WHERE jsonb_array_length(coalesce(fiche_definitions, '[]'::jsonb)) > 0)::int AS avec_fiches
      FROM chatbot_configs GROUP BY 1 ORDER BY 1
  `);

  const invalidConfigRefs = await rows(`
    SELECT 'connaissances' AS kind, count(*)::int AS references_invalides
      FROM chatbot_configs c
      CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(c.data_selection->'connaissanceIds', '[]'::jsonb)) ref(id)
     WHERE NOT EXISTS (SELECT 1 FROM base_connaissances b WHERE b.id = ref.id::uuid AND b.organization_id = c.organization_id)
    UNION ALL
    SELECT 'medias', count(*)::int
      FROM chatbot_configs c
      CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(c.data_selection->'mediaIds', '[]'::jsonb)) ref(id)
     WHERE NOT EXISTS (SELECT 1 FROM medias m WHERE m.id = ref.id::uuid AND m.organization_id = c.organization_id)
  `);

  const sources = await rows(`
    SELECT coalesce((sources->>'connaissances')::boolean, false)::text AS connaissances,
           coalesce((sources->>'phototheque')::boolean, false)::text AS photos,
           coalesce((sources->>'lien')::boolean, false)::text AS liens,
           count(*)::int AS chatbots
      FROM chat_links GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
  `);

  const fiches = await rows(`
    SELECT organization_id::text, count(*)::int AS total,
           count(DISTINCT fiche_key)::int AS modeles_utilises,
           count(*) FILTER (WHERE archivee)::int AS archivees,
           min(created_at)::date::text AS plus_ancienne,
           max(created_at)::date::text AS plus_recente
      FROM fiches GROUP BY 1 ORDER BY 1
  `);

  const output = `# Audit unification fiches — préprod

- **Date** : ${new Date().toISOString().slice(0, 10)}
- **Mode** : lecture seule
- **Base** : préprod

## Volumétrie

${table(["metric", "value"], totals)}

## Portées existantes

${table(["kind", "organization_id", "total", "globales", "scopees", "max_liens_par_element"], scopes)}

## Références de portée orphelines

${table(["kind", "organization_id", "references_orphelines"], invalidScopes)}

## Doublons de titres / libellés

${table(["kind", "organization_id", "value", "occurrences"], duplicates)}

## Catégories

${table(["kind", "associations", "categories"], categories)}

## Médias

${table(["type", "total", "actifs", "photos_sans_fichier", "liens_sans_url", "octets_stockes"], media)}

## Configurations chatbot

${table(["organization_id", "configurations", "avec_connaissances_selectionnees", "avec_medias_selectionnes", "avec_fiches"], configs)}

## Références de configuration invalides

${table(["kind", "references_invalides"], invalidConfigRefs)}

## Sources activées sur les chatbots

${table(["connaissances", "photos", "liens", "chatbots"], sources)}

## Fiches existantes

${table(["organization_id", "total", "modeles_utilises", "archivees", "plus_ancienne", "plus_recente"], fiches)}

## Lecture pour la migration

- Les connaissances et médias sont majoritairement scopés par 'chatLinkIds'.
- Une portée au niveau du modèle ne peut donc pas être appliquée sans override de compatibilité par fiche.
- Les configurations qui sélectionnent des connaissances ou médias doivent être converties vers les identifiants de fiches.
- Les catégories sont réparties entre trois tables d’association : media, connaissance et lien.
- Les photos doivent conserver leur clé de stockage, leur type MIME et leur taille.
- Aucun identifiant legacy n’existe encore : le mapping devra être créé pendant le backfill.
- Aucun modèle de fiche par défaut n’existe encore.
`;

  process.stdout.write(output);
} finally {
  await pool.end();
}
