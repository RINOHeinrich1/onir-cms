import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { assetParams, operationalFixture } from "./project-operational";
import { importedRow } from "./project-template-catalog";

/** Synthetic metadata only. The deliberately invalid credential fields are never
 * decoded, used or returned; any accidental provider construction is a defect. */
export async function makeOperationalDbFixture(pool: Pool, a: string, b: string, c: string) {
  const key = `operational-${randomUUID()}`;
  const row = importedRow(key, {}, { params: assetParams });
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
  for (const org of [a, b, c])
    await pool.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES ($1,$2)",
      [org, template.id],
    );
  const provider = (
    await pool.query<{ id: string }>(
      `INSERT INTO ai_providers(organization_id,label,preset,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
      VALUES ($1,'PRIVATE_PROVIDER_C2D','deepseek','https://example.invalid/PRIVATE_URL_C2D','INVALID_CIPHER_C2D','INVALID_IV_C2D','INVALID_TAG_C2D','PRIVATE_HINT_C2D') RETURNING id`,
      [b],
    )
  ).rows[0];
  if (!provider) throw Error("provider fixture");
  const model = (
    await pool.query<{ id: string }>(
      `INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label)
      VALUES ($1,$2,'deepseek-flash','PRIVATE_MODEL_C2D') RETURNING id`,
      [b, provider.id],
    )
  ).rows[0];
  if (!model) throw Error("model fixture");
  const cluster = (
    await pool.query<{ id: string }>(
      "INSERT INTO ai_clusters(organization_id,label) VALUES ($1,'PRIVATE_CLUSTER_C2D') RETURNING id",
      [b],
    )
  ).rows[0];
  if (!cluster) throw Error("cluster fixture");
  await pool.query(
    "INSERT INTO ai_cluster_members(cluster_id,organization_id,position,provider_id,model) VALUES ($1,$2,1,$3,'deepseek-flash')",
    [cluster.id, b, provider.id],
  );
  await pool.query("INSERT INTO ai_cluster_grants(organization_id,cluster_id) VALUES ($1,$2)", [
    a,
    cluster.id,
  ]);
  await pool.query(
    "INSERT INTO organization_ai_usage_defaults(organization_id,usage,target_kind,cluster_id) VALUES ($1,'response','cluster',$2),($1,'assistant','cluster',$2)",
    [a, cluster.id],
  );
  await pool.query(
    "INSERT INTO organization_ai_usage_defaults(organization_id,usage,target_kind,provider_id,model) VALUES ($1,'response','model',$2,'deepseek-flash')",
    [b, provider.id],
  );
  await pool.query("UPDATE organizations SET max_storage_bytes=1000 WHERE id=ANY($1::uuid[])", [
    [a, b, c],
  ]);
  await pool.query("UPDATE organizations SET max_storage_bytes=100 WHERE id=$1", [b]);
  await pool.query("UPDATE organizations SET max_chatbots=0 WHERE id=$1", [c]);
  await pool.query(
    `INSERT INTO organization_ai_budgets(organization_id,max_tokens,tokens_used,token_reset_mode,token_reset_days,token_period_started_at)
      VALUES ($1,100,73,'duration',1,now()-interval '3 days')`,
    [a],
  );
  await pool.query(
    "INSERT INTO organization_ai_allocations(organization_id,target_kind,cluster_id,max_tokens,tokens_used) VALUES ($1,'cluster',$2,100,73)",
    [a, cluster.id],
  );
  const counts = async () =>
    (
      await pool.query(`SELECT
    (SELECT count(*) FROM chat_links) AS links,
    (SELECT count(*) FROM chatbot_configs) AS configs,
    (SELECT count(*) FROM fiche_collectes) AS models,
    (SELECT count(*) FROM fiches) AS records,
    (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM visual_template_versions) AS versions,
    (SELECT count(*) FROM organization_visual_templates) AS assignments,
    (SELECT count(*) FROM visual_template_assets) AS assets,
    (SELECT count(*) FROM template_param_assets) AS params,
    (SELECT count(*) FROM fiche_resources) AS resources,
    (SELECT count(*) FROM webhook_endpoints) AS webhooks,
    (SELECT count(*) FROM webhook_deliveries) AS deliveries,
    (SELECT count(*) FROM ai_usage_events) AS usage`)
    ).rows[0];
  const facts = async () => ({
    budget: (
      await pool.query("SELECT * FROM organization_ai_budgets WHERE organization_id=$1", [a])
    ).rows,
    allocations: (
      await pool.query(
        "SELECT * FROM organization_ai_allocations WHERE organization_id=$1 ORDER BY id",
        [a],
      )
    ).rows,
    defaults: (
      await pool.query(
        "SELECT * FROM organization_ai_usage_defaults WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,usage",
        [[a, b, c]],
      )
    ).rows,
  });
  return {
    body: operationalFixture(key),
    counts,
    facts,
    privateValues: [
      template.id,
      version.id,
      provider.id,
      model.id,
      cluster.id,
      "PRIVATE_PROVIDER_C2D",
      "PRIVATE_URL_C2D",
      "INVALID_CIPHER_C2D",
      "INVALID_IV_C2D",
      "INVALID_TAG_C2D",
      "PRIVATE_HINT_C2D",
      "PRIVATE_MODEL_C2D",
      "PRIVATE_CLUSTER_C2D",
    ],
    grant: () =>
      pool.query(
        "INSERT INTO ai_model_grants(organization_id,provider_id,model_id) VALUES ($1,$2,'deepseek-flash')",
        [a, provider.id],
      ),
    disable: () =>
      pool.query("UPDATE ai_provider_models SET enabled=false,updated_at=now() WHERE id=$1", [
        model.id,
      ]),
  };
}
