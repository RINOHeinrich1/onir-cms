#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { configRef, planLegacySourceConfig } from "./legacy-source-conversion.mjs";

const args = process.argv.slice(2);
let applyHash;
let policyPath;
let materializePath;
let maintenanceConfirmed = false;
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--apply" && applyHash === undefined) applyHash = args[++index];
  else if (arg === "--tool-policies" && policyPath === undefined) policyPath = args[++index];
  else if (arg === "--materialize-empty" && materializePath === undefined)
    materializePath = args[++index];
  else if (arg === "--maintenance-confirmed") maintenanceConfirmed = true;
  else throw new Error(`Argument inconnu : ${arg}`);
  if (
    (arg === "--apply" && !applyHash) ||
    (arg === "--tool-policies" && !policyPath) ||
    (arg === "--materialize-empty" && !materializePath)
  )
    throw new Error(`Valeur requise : ${arg}`);
}
if (applyHash !== undefined && (!/^[0-9a-f]{64}$/.test(applyHash) || !maintenanceConfirmed)) {
  throw new Error("Application : empreinte du plan + --maintenance-confirmed requis");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis");
const policies = policyPath === undefined ? {} : JSON.parse(await readFile(policyPath, "utf8"));
if (
  !policies ||
  typeof policies !== "object" ||
  Array.isArray(policies) ||
  Object.values(policies).some(
    (value) => !value || typeof value !== "object" || Array.isArray(value),
  )
)
  throw new Error("Fichier de politiques invalide");
const materialize =
  materializePath === undefined ? {} : JSON.parse(await readFile(materializePath, "utf8"));
if (
  !materialize ||
  typeof materialize !== "object" ||
  Array.isArray(materialize) ||
  Object.values(materialize).some((value) =>
    Array.isArray(value)
      ? value.some((key) => typeof key !== "string")
      : !value || typeof value !== "object" || Array.isArray(value),
  )
)
  throw new Error("Fichier de matérialisation invalide");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client = await pool.connect();
try {
  await client.query(
    applyHash === undefined
      ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
      : "BEGIN ISOLATION LEVEL SERIALIZABLE",
  );
  if (applyHash !== undefined) {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(
      "LOCK TABLE chatbot_configs, chat_links, fiche_collectes, fiches, fiche_chat_links, conversations IN SHARE ROW EXCLUSIVE MODE",
    );
  }
  const { rows: schema } = await client.query(
    "SELECT name FROM schema_migrations WHERE name LIKE '0130%' LIMIT 1",
  );
  if (schema.length !== 1)
    throw new Error(
      "Exécuter après les migrations 0111–0130, sur une copie restaurée en premier lieu",
    );
  const { rows: configs } = await client.query(`
    SELECT c.id::text, c.organization_id::text, c.chat_link_id::text, c.version,
           c.mission, c.information_sources, c.data_selection, c.search_tool,
           l.sources AS link_sources, l.current_config_id::text,
           (c.version = max(c.version) OVER (PARTITION BY c.organization_id, c.chat_link_id)) AS last_version,
           EXISTS (SELECT 1 FROM conversations v WHERE v.config_id = c.id AND v.organization_id = c.organization_id) AS referenced
      FROM chatbot_configs c
      JOIN chat_links l ON l.id = c.chat_link_id AND l.organization_id = c.organization_id
     ORDER BY c.organization_id, c.chat_link_id, c.version, c.id
  `);
  const { rows: total } = await client.query("SELECT count(*)::int AS n FROM chatbot_configs");
  if (total[0].n !== configs.length) throw new Error("Configurations orphelines : arrêt");
  const { rows: models } = await client.query(`
    SELECT organization_id::text, key, fields, scope_mode,
           ARRAY(SELECT x::text FROM unnest(chat_link_ids) AS x ORDER BY x) AS chat_link_ids
      FROM fiche_collectes ORDER BY organization_id, key
  `);
  const { rows: records } = await client.query(`
    SELECT f.organization_id::text, f.id::text, f.legacy_id::text, m.key AS model_key,
           f.archivee, f.scope_mode,
           ARRAY(SELECT r.chat_link_id::text FROM fiche_chat_links r
                  WHERE r.fiche_id = f.id AND r.organization_id = f.organization_id
                  ORDER BY r.chat_link_id) AS chat_link_ids
      FROM fiches f JOIN fiche_collectes m ON m.id = f.fiche_collecte_id AND m.organization_id = f.organization_id
     ORDER BY f.organization_id, m.key, f.id
  `);
  const byOrg = (items) => {
    const grouped = new Map();
    for (const item of items) {
      const entries = grouped.get(item.organization_id) ?? [];
      entries.push(item);
      grouped.set(item.organization_id, entries);
    }
    return grouped;
  };
  const modelMap = byOrg(models);
  const recordMap = byOrg(records);
  const knownRefs = new Set(configs.map((row) => configRef(row.id)));
  if (Object.keys(policies).some((ref) => !knownRefs.has(ref)))
    throw new Error("Politique associée à une configuration inconnue");
  if (Object.keys(materialize).some((ref) => !knownRefs.has(ref)))
    throw new Error("Matérialisation associée à une configuration inconnue");
  const plans = configs.map((row) => {
    const ref = configRef(row.id);
    const keys = materialize[ref];
    const materializeEmpty = Array.isArray(keys)
      ? Object.fromEntries(keys.map((key) => [key, true]))
      : (keys ?? {});
    return planLegacySourceConfig(
      row,
      modelMap.get(row.organization_id) ?? [],
      recordMap.get(row.organization_id) ?? [],
      Object.hasOwn(policies, ref) ? policies[ref] : {},
      { materializeEmpty },
    );
  });
  const hash = createHash("sha256")
    .update(JSON.stringify({ configs, models, records, plans }))
    .digest("hex");
  const summary = {
    total: configs.length,
    unified: 0,
    ready: 0,
    blocked: 0,
    legacyCurrent: 0,
    legacyReferenced: 0,
  };
  const report = plans.flatMap((plan, index) => {
    summary[plan.status]++;
    if (plan.status === "unified") return [];
    const row = configs[index];
    const current = row.id === row.current_config_id || row.last_version;
    if (current) summary.legacyCurrent++;
    if (row.referenced) summary.legacyReferenced++;
    const proposed = Object.fromEntries(
      Object.entries(plan.informationSources.dataSources.models).map(([key, source]) => [
        key,
        {
          mode: source.mode,
          selectedIdCount: source.ficheIds.length,
          fieldUsage: source.fieldUsage,
        },
      ]),
    );
    return [
      {
        ref: plan.ref,
        status: plan.status,
        current,
        referenced: row.referenced,
        warnings: plan.warnings,
        blockers: plan.blockers,
        counts: plan.counts,
        toolFieldsForReview: plan.toolFieldsForReview,
        proposed,
      },
    ];
  });
  console.log(
    JSON.stringify(
      { mode: applyHash === undefined ? "dry-run" : "apply", hash, summary, report },
      null,
      2,
    ),
  );
  if (applyHash !== undefined) {
    if (hash !== applyHash) throw new Error("Plan modifié depuis sa revue : refaire la simulation");
    if (summary.blocked !== 0)
      throw new Error("Configurations bloquées : aucune écriture effectuée");
    let updated = 0;
    for (let index = 0; index < plans.length; index++) {
      const plan = plans[index];
      if (plan.status !== "ready") continue;
      const row = configs[index];
      const result = await client.query(
        `UPDATE chatbot_configs SET information_sources = $1::jsonb
        WHERE id = $2::uuid AND organization_id = $3::uuid
          AND information_sources IS NOT DISTINCT FROM $4::jsonb`,
        [
          JSON.stringify(plan.informationSources),
          row.id,
          row.organization_id,
          row.information_sources === null ? null : JSON.stringify(row.information_sources),
        ],
      );
      if (result.rowCount !== 1) throw new Error("Configuration modifiée : rollback intégral");
      updated++;
    }
    await client.query("COMMIT");
    console.log(JSON.stringify({ committed: true, updated }));
  } else {
    await client.query("ROLLBACK");
  }
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
