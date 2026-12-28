import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { buildBusinessViewCatalog } from "@/application/use-cases/business-views/catalog-loader";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import { makeSourceDbFixture } from "./project-source-db";
import { importedRow } from "./project-template-catalog";
import { ficheContract, viewContract, viewFixture } from "./project-views";

/** Fixture SQL deliberately seeds verified manifest metadata, not imported
 * assets. B2 qualified import. A/B have different global publication defaults;
 * real B view and attachment are opaque to the C2-C preview. */
export async function makeViewDbFixture(pool: Pool, a: string, b: string) {
  const sources = await makeSourceDbFixture(pool, a, b);
  const key = `view-${randomUUID()}`;
  const row = importedRow(key, {}, { data: { contracts: [viewContract(), ficheContract()] } });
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
  for (const organization of [a, b])
    await pool.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES ($1,$2)",
      [organization, template.id],
    );
  const mapping = {
    collection: "items",
    item: { name: { kind: "field", field: "nom" }, price: { kind: "field", field: "prix" } },
  };
  const fiche = (
    await pool.query<{ id: string }>(
      `INSERT INTO template_fiche_data_bindings(organization_id,template_version_id,contract_key,mode,model_id,model_version,mapping,max_rows)
    VALUES ($1,$2,'products','fiche_model',$3,$4,$5::jsonb,100) RETURNING id`,
      [a, version.id, sources.modelA.id, sources.modelA.version, JSON.stringify(mapping)],
    )
  ).rows[0];
  if (!fiche) throw Error("default fixture");

  // Real persisted B view using the native compiler and repository, no execution.
  const plan: BusinessViewPlan = {
    dslVersion: 1,
    kind: "plan",
    plan: { source: { modelId: sources.modelB.id }, metrics: [{ alias: "total", op: "count" }] },
    testVariables: {},
  };
  const compiled = compileBusinessViewPlan({
    plan,
    catalog: buildBusinessViewCatalog(b, [sources.modelB]),
    organizationId: b,
  });
  if (!compiled.ok) throw Error("fixture compile");
  const view = await pgBusinessViewRepository(pool).create({
    organizationId: b,
    title: "PRIVATE_B_VIEW_C2C",
    question: "Private fixture",
    scope: { type: "models", ids: [sources.modelB.id] },
    scopeHash: "fixture",
    dslVersion: 1,
    plan,
    testVariables: {},
    compiledSql: compiled.value.sql,
    planHash: compiled.value.planHash,
    sqlHash: compiled.value.sqlHash,
    compilerVersion: compiled.value.compilerVersion,
    modelVersions: { [sources.modelB.id]: sources.modelB.version },
    status: "active",
  });
  if (!view.parameterContractVersion || !view.parameterContractHash || !view.parameterSemanticHash)
    throw Error("fixture contract");
  const attachments = pgBusinessViewAttachmentRepository(pool);
  const attachment = await attachments.upsert({
    organizationId: b,
    businessViewId: view.id,
    chatLinkId: sources.linkB,
    enabled: true,
    surfaces: ["page"],
    parameterBindings: [],
    runtimeDefaults: {},
    exposedColumns: ["total"],
    cacheTtlSeconds: 0,
    validatedContractVersion: view.parameterContractVersion,
    validatedContractHash: view.parameterContractHash,
    validatedSemanticHash: view.parameterSemanticHash,
  });
  // Historical/global binding supported by native resolver, not constructible
  // by public publisher today. Seed explicitly to verify no automatic adoption.
  const bvDefault = await attachments.publishTemplateBinding({
    organizationId: b,
    templateVersionId: version.id,
    contractKey: "sales",
    linkId: null,
    surface: "page",
    attachmentId: attachment.id,
    validatedContractVersion: view.parameterContractVersion,
    validatedContractHash: view.parameterContractHash,
    validatedSemanticHash: view.parameterSemanticHash,
  });
  const body = viewFixture(key, sources.modelA);
  body.spec.bindings = []; // omissions must not silently activate target defaults
  const external = viewFixture(key, sources.modelA);
  const h = {
    contractVersion: 3,
    contractHash: `sha256:${"a".repeat(64)}`,
    semanticHash: `sha256:${"b".repeat(64)}`,
    policyHash: `sha256:${"c".repeat(64)}`,
  };
  external.spec.businessViews = [];
  external.spec.attachments = [{ kind: "external", ref: attachment.id, ...h }];
  Object.assign(external.spec.bindings[0], { attachmentRef: attachment.id, ...h });
  const counts = async () => ({
    ...(await sources.counters()),
    ...(
      await pool.query(`SELECT
      (SELECT count(*) FROM business_views) AS views,
      (SELECT count(*) FROM business_view_parameter_contracts) AS contracts,
      (SELECT count(*) FROM business_view_attachments) AS attachments,
      (SELECT count(*) FROM business_view_executions) AS executions,
      (SELECT count(*) FROM template_business_view_bindings) AS bv_bindings,
      (SELECT count(*) FROM template_fiche_data_bindings) AS fiche_bindings,
      (SELECT count(*) FROM runtime_business_view_audits) AS audits,
      (SELECT count(*) FROM visual_template_assets) AS assets`)
    ).rows[0],
  });
  const facts = async () => ({
    ...(await sources.nativeFacts()),
    fiche: (await pool.query("SELECT * FROM template_fiche_data_bindings WHERE id=$1", [fiche.id]))
      .rows,
    binding: (
      await pool.query("SELECT * FROM template_business_view_bindings WHERE id=$1", [bvDefault.id])
    ).rows,
    view: (await pool.query("SELECT * FROM business_views WHERE id=$1", [view.id])).rows,
    attachment: (
      await pool.query("SELECT * FROM business_view_attachments WHERE id=$1", [attachment.id])
    ).rows,
    contract: (
      await pool.query(
        "SELECT * FROM business_view_parameter_contracts WHERE business_view_id=$1",
        [view.id],
      )
    ).rows,
  });
  const changeDefault = () =>
    pool.query(
      "UPDATE template_fiche_data_bindings SET revision=revision+1, updated_at=now() WHERE id=$1",
      [fiche.id],
    );
  return {
    body,
    external,
    counts,
    facts,
    changeDefault,
    privateIds: [
      template.id,
      version.id,
      view.id,
      attachment.id,
      bvDefault.id,
      fiche.id,
      sources.modelA.id,
      sources.modelB.id,
      sources.linkB,
    ],
    externalRef: attachment.id,
  };
}
