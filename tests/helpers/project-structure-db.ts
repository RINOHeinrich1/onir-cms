import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { structureFixture, structureModel, structurePolicy } from "./project-structure";
import { importedRow } from "./project-template-catalog";

/** Native fixture in a disposable DB, no secret/provider or business record.
 * The catalogue row has explicit health=ok for metadata-only B1. */
export async function makeStructureDbFixture(pool: Pool, a: string, b: string, c: string) {
  const key = `structure-${randomUUID()}`;
  const source = structureModel(`profile-${randomUUID()}`);
  const repo = pgFicheCollecteRepository(pool, { bypassCache: true });
  const aModel = await repo.create(a, source, null);
  const bModel = await repo.create(b, { ...source, label: "PRIVATE_B_MODEL_C3B1" }, null);
  if (!source.retrieval) throw Error("retrieval fixture");
  await repo.setRetrieval(a, aModel.id, source.retrieval);
  await repo.setDefaultScope(a, aModel.id, "none", []);
  const model = await repo.findByKey(a, source.key);
  if (!model) throw Error("profile fixture");
  const history = await repo.listVersions(a, model.id);
  if (history.length !== 1 || !history[0]) throw Error("history fixture");
  const privacy = await pgConfidentialiteRepository(pool).create(a, {
    ...structurePolicy,
    createdBy: null,
  });
  const foreignPrivacy = await pgConfidentialiteRepository(pool).create(b, {
    ...structurePolicy,
    texte: "PRIVATE_B_POLICY_C3B1",
    createdBy: null,
  });
  const row = importedRow(key);
  const template = (
    await pool.query<{ id: string }>(
      "INSERT INTO visual_templates (key,name) VALUES ($1,$2) RETURNING id",
      [key, row.name],
    )
  ).rows[0];
  if (!template) throw Error("template fixture");
  const version = (
    await pool.query<{ id: string }>(
      `INSERT INTO visual_template_versions (template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ok') RETURNING id`,
      [
        template.id,
        row.version,
        row.hostProtocol,
        row.trustLevel,
        row.mode,
        JSON.stringify(row.manifest),
        row.entry,
        row.integrity,
      ],
    )
  ).rows[0];
  if (!version) throw Error("version fixture");
  await pool.query(
    "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES ($1,$2)",
    [a, template.id],
  );
  await pool.query("UPDATE organizations SET max_chatbots=20 WHERE id=ANY($1::uuid[])", [
    [a, b, c],
  ]);
  await pool.query(
    `INSERT INTO organization_ai_budgets(organization_id,max_tokens,tokens_used,token_reset_mode,token_reset_days,token_period_started_at)
     VALUES ($1,100,73,'duration',1,now()-interval '3 days')`,
    [a],
  );
  const bundle = structureFixture(model, key);
  const counters = async () =>
    (
      await pool.query(`SELECT
    (SELECT count(*) FROM chat_links) AS links,
    (SELECT count(*) FROM chatbot_configs) AS configs,
    (SELECT count(*) FROM fiche_collectes) AS models,
    (SELECT count(*) FROM fiche_collecte_versions) AS histories,
    (SELECT count(*) FROM fiches) AS records,
    (SELECT count(*) FROM fiche_chat_links) AS record_acl,
    (SELECT count(*) FROM confidentialites) AS privacy,
    (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM visual_template_versions) AS versions,
    (SELECT count(*) FROM organization_visual_templates) AS assignments,
    (SELECT count(*) FROM visual_template_assets) AS assets,
    (SELECT count(*) FROM app_users) AS accounts,
    (SELECT count(*) FROM ai_usage_events) AS usage,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_allocations) AS allocations`)
    ).rows[0];
  const facts = async () => ({
    models: (
      await pool.query("SELECT * FROM fiche_collectes WHERE id=ANY($1::uuid[]) ORDER BY id", [
        [model.id, bModel.id],
      ])
    ).rows,
    versions: (
      await pool.query(
        "SELECT * FROM fiche_collecte_versions WHERE fiche_collecte_id=ANY($1::uuid[]) ORDER BY id",
        [[model.id, bModel.id]],
      )
    ).rows,
    policies: (
      await pool.query("SELECT * FROM confidentialites WHERE id=ANY($1::uuid[]) ORDER BY id", [
        [privacy.id, foreignPrivacy.id],
      ])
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
  const occupy = async () => {
    const link = (
      await pool.query<{ id: string }>(
        `INSERT INTO chat_links (organization_id,token_hash,type,label,actif,profile_model_id,registration_requires_approval,registration_two_factor_required)
       VALUES ($1,$2,'standard','C3B1 inactive profile',false,$3,true,true) RETURNING id`,
        [a, randomUUID(), model.id],
      )
    ).rows[0];
    if (!link) throw Error("occupied fixture");
    return link.id;
  };
  const restrict = async (id: string) => {
    await pool.query(
      "UPDATE fiche_collectes SET scope_mode='restricted',chat_link_ids=ARRAY[$2::uuid],default_scope_mode='restricted',default_chat_link_ids=ARRAY[$2::uuid] WHERE id=$1",
      [model.id, id],
    );
    const current = await repo.findByKey(a, model.key);
    if (!current) throw Error("restricted fixture");
    return structureFixture(current, key);
  };
  return {
    bundle,
    model,
    privacy,
    history: history[0],
    template,
    version,
    counters,
    facts,
    occupy,
    restrict,
    privateValues: [
      model.id,
      bModel.id,
      privacy.id,
      foreignPrivacy.id,
      history[0].id,
      template.id,
      version.id,
      "PRIVATE_B_POLICY_C3B1",
      "PRIVATE_B_MODEL_C3B1",
    ],
  };
}
