import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { functionalContracts, functionalFixture, functionalModel } from "./project-functional";
import { importedRow } from "./project-template-catalog";

/** Native metadata, default binding and a private row in real disposable PG.
 * The application only receives the bundle, never the fixture connection. */
export async function makeFunctionalDbFixture(pool: Pool, a: string, b: string, c: string) {
  const key = `functional-${randomUUID()}`;
  const source = functionalModel(`sales-${randomUUID()}`);
  const repo = pgFicheCollecteRepository(pool, { bypassCache: true });
  const first = await repo.create(a, source, null);
  const second = await repo.create(b, { ...source, label: "PRIVATE_B_MODEL_C3B2" }, null);
  if (!source.retrieval) throw Error("retrieval fixture");
  await repo.setRetrieval(a, first.id, source.retrieval);
  await repo.setRetrieval(b, second.id, source.retrieval);
  const model = await repo.findByKey(a, source.key);
  if (!model) throw Error("model");
  const history = await repo.listVersions(a, model.id);
  if (history.length !== 1 || !history[0]) throw Error("history fixture");
  const foreignRow = randomUUID();
  await pool.query(
    `INSERT INTO fiches (id,organization_id,fiche_collecte_id,fiche_key,definition,data,scope_mode,archivee)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,'global',false)`,
    [
      foreignRow,
      b,
      second.id,
      second.key,
      JSON.stringify({ ...source, systemPrompt: "" }),
      JSON.stringify({ nom: "PRIVATE_B_DATA_C3B2", prix: 7, description: "private" }),
    ],
  );
  const manifest = importedRow(key, {}, functionalContracts());
  const template = (
    await pool.query<{ id: string }>(
      "INSERT INTO visual_templates (key,name) VALUES ($1,$2) RETURNING id",
      [key, manifest.name],
    )
  ).rows[0];
  if (!template) throw Error("template");
  const templateVersion = (
    await pool.query<{ id: string }>(
      `INSERT INTO visual_template_versions (template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ok') RETURNING id`,
      [
        template.id,
        manifest.version,
        manifest.hostProtocol,
        manifest.trustLevel,
        manifest.mode,
        JSON.stringify(manifest.manifest),
        manifest.entry,
        manifest.integrity,
      ],
    )
  ).rows[0];
  if (!templateVersion) throw Error("version");
  for (const organization of [a, b])
    await pool.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES ($1,$2)",
      [organization, template.id],
    );
  const mapping = {
    collection: "items",
    item: { name: { kind: "field", field: "nom" }, price: { kind: "field", field: "prix" } },
  };
  const binding = (
    await pool.query<{ id: string }>(
      `INSERT INTO template_fiche_data_bindings(organization_id,template_version_id,contract_key,mode,model_id,model_version,mapping,max_rows)
     VALUES ($1,$2,'products','fiche_model',$3,$4,$5::jsonb,100) RETURNING id`,
      [a, templateVersion.id, model.id, model.version, JSON.stringify(mapping)],
    )
  ).rows[0];
  if (!binding) throw Error("default");
  await pool.query("UPDATE organizations SET max_chatbots=20 WHERE id=ANY($1::uuid[])", [
    [a, b, c],
  ]);
  await pool.query(
    `INSERT INTO organization_ai_budgets(organization_id,max_tokens,tokens_used,token_reset_mode,token_reset_days,token_period_started_at)
     VALUES ($1,100,73,'duration',1,now()-interval '3 days')`,
    [a],
  );
  const bundle = functionalFixture(model, key);
  // Current native model can include automatic timestamp fields; the record
  // is deliberately validated against the exact normalized definition.
  const counters = async () =>
    (
      await pool.query(`SELECT
    (SELECT count(*) FROM chat_links) AS links,
    (SELECT count(*) FROM chatbot_configs) AS configs,
    (SELECT count(*) FROM fiche_collectes) AS models,
    (SELECT count(*) FROM fiche_collecte_versions) AS histories,
    (SELECT count(*) FROM fiches) AS records,
    (SELECT count(*) FROM fiche_chat_links) AS record_acl,
    (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM visual_template_versions) AS versions,
    (SELECT count(*) FROM organization_visual_templates) AS assignments,
    (SELECT count(*) FROM visual_template_assets) AS assets,
    (SELECT count(*) FROM business_views) AS views,
    (SELECT count(*) FROM business_view_parameter_contracts) AS contracts,
    (SELECT count(*) FROM business_view_attachments) AS attachments,
    (SELECT count(*) FROM business_view_executions) AS executions,
    (SELECT count(*) FROM template_business_view_bindings) AS bv_bindings,
    (SELECT count(*) FROM template_fiche_data_bindings) AS fiche_bindings,
    (SELECT count(*) FROM runtime_business_view_audits) AS audits,
    (SELECT count(*) FROM app_users) AS accounts,
    (SELECT count(*) FROM ai_usage_events) AS usage,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_allocations) AS allocations`)
    ).rows[0];
  const facts = async () => ({
    models: (
      await pool.query("SELECT * FROM fiche_collectes WHERE id=ANY($1::uuid[]) ORDER BY id", [
        [model.id, second.id],
      ])
    ).rows,
    versions: (
      await pool.query(
        "SELECT * FROM fiche_collecte_versions WHERE fiche_collecte_id=ANY($1::uuid[]) ORDER BY id",
        [[model.id, second.id]],
      )
    ).rows,
    records: (await pool.query("SELECT * FROM fiches WHERE id=$1", [foreignRow])).rows,
    defaults: (
      await pool.query("SELECT * FROM template_fiche_data_bindings WHERE id=$1", [binding.id])
    ).rows,
    budgets: (
      await pool.query("SELECT * FROM organization_ai_budgets WHERE organization_id=$1", [a])
    ).rows,
    assignments: (
      await pool.query(
        "SELECT * FROM organization_visual_templates WHERE template_id=$1 ORDER BY organization_id",
        [template.id],
      )
    ).rows,
  });
  const changeDefault = () =>
    pool.query(
      "UPDATE template_fiche_data_bindings SET revision=revision+1, updated_at=now() WHERE id=$1",
      [binding.id],
    );
  return {
    bundle,
    model,
    history: history[0],
    counters,
    facts,
    changeDefault,
    foreignRow,
    privateValues: [
      model.id,
      second.id,
      history[0].id,
      foreignRow,
      template.id,
      templateVersion.id,
      binding.id,
      "PRIVATE_DELIVERED_PAYLOAD",
      "PRIVATE_B_MODEL_C3B2",
      "PRIVATE_B_DATA_C3B2",
    ],
  };
}
