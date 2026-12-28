import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";

/** Real SQL fixtures only in the explicitly disposable recipe database.
 * The application preview never receives the pool or the row payload. */
export async function makeSourceDbFixture(pool: Pool, a: string, b: string) {
  const definition = rich.spec.dependencies.models[0];
  if (!definition) throw Error("model");
  const parsed = validateFicheCollecte({
    ...definition.definition,
    key: `source-${randomUUID()}`,
    ownershipPolicy: "shared",
  });
  if (!parsed.ok) throw Error("model invalid");
  const repo = pgFicheCollecteRepository(pool, { bypassCache: true });
  const first = await repo.create(a, parsed.value, null);
  const second = await repo.create(b, parsed.value, null);
  async function link(org: string) {
    const {
      rows: [row],
    } = await pool.query<{ id: string }>(
      "INSERT INTO chat_links (organization_id,token_hash,type,label,actif) VALUES ($1,$2,'standard','Source fixture',false) RETURNING id",
      [org, randomUUID()],
    );
    if (!row) throw Error("fixture");
    return row.id;
  }
  const linkA = await link(a),
    linkA2 = await link(a),
    linkB = await link(b);
  const retrieval = {
    mode: "search_v2",
    indexFields: [{ name: "nom" }],
    maxCandidates: 40,
    maxResults: 5,
    plannerMaxTokens: 4096,
    plannerTimeoutMs: 20000,
  };
  for (const [model, id] of [
    [first, linkA],
    [second, linkB],
  ] as const) {
    await pool.query(
      "UPDATE fiche_collectes SET scope_mode='restricted',chat_link_ids=ARRAY[$2::uuid],default_scope_mode='restricted',default_chat_link_ids=ARRAY[$2::uuid],retrieval=$3::jsonb WHERE id=$1",
      [model.id, id, JSON.stringify(retrieval)],
    );
  }
  const foreignRow = randomUUID();
  await pool.query(
    `INSERT INTO fiches (id,organization_id,fiche_collecte_id,fiche_key,definition,data,scope_mode,archivee)
    VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,'global',false)`,
    [
      foreignRow,
      b,
      second.id,
      second.key,
      JSON.stringify({ ...parsed.value, systemPrompt: "" }),
      JSON.stringify({ nom: "PRIVATE_TENANT_B_C2B", prix: 12, description: "test" }),
    ],
  );
  const modelA = await repo.findByKey(a, first.key);
  const modelB = await repo.findByKey(b, second.key);
  if (!modelA || !modelB) throw Error("fixture lookup");
  const counters = async () =>
    (
      await pool.query(`SELECT
    (SELECT count(*) FROM fiche_collectes) AS models,
    (SELECT count(*) FROM fiche_collecte_versions) AS versions,
    (SELECT count(*) FROM fiches) AS records,
    (SELECT count(*) FROM fiche_chat_links) AS record_acl,
    (SELECT count(*) FROM chat_links) AS links,
    (SELECT count(*) FROM chatbot_configs) AS configs,
    (SELECT count(*) FROM organization_visual_templates) AS assignments,
    (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM app_users) AS accounts,
    (SELECT count(*) FROM ai_usage_events) AS events,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_budgets) AS budgets,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_allocations) AS allocations`)
    ).rows[0];
  const nativeFacts = async () => ({
    models: (
      await pool.query(
        "SELECT id,scope_mode,chat_link_ids,default_scope_mode,default_chat_link_ids,ownership_policy,retrieval,updated_at FROM fiche_collectes WHERE id=ANY($1::uuid[]) ORDER BY id",
        [[first.id, second.id]],
      )
    ).rows,
    record: (
      await pool.query("SELECT id,data,scope_mode,archivee FROM fiches WHERE id=$1", [foreignRow])
    ).rows,
  });
  async function changeAcl() {
    await pool.query(
      "UPDATE fiche_collectes SET chat_link_ids=ARRAY[$2::uuid],default_chat_link_ids=ARRAY[$2::uuid] WHERE id=$1",
      [first.id, linkA2],
    );
  }
  return { modelA, modelB, foreignRow, linkA, linkA2, linkB, counters, nativeFacts, changeAcl };
}
