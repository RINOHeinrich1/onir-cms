import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { Session } from "@/application/ports/session-repository";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import {
  commitFinalProjectPlan,
  type ProjectFinalCommitOptions,
} from "@/infrastructure/project-bundle/commit-final-plan";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import richExample from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { functionalChoices, functionalContracts } from "../helpers/project-functional";
import { makeFunctionalDbFixture } from "../helpers/project-functional-db";
import { makeB3DbFixture } from "../helpers/project-operational-resolution-db";
import { catalogManifest, ENTRY } from "../helpers/project-template-catalog";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
let mediaDir = "";
const envKeys = [
  "SESSION_SECRET",
  "ONIR_BUSINESS_VIEW_CHAT",
  "ONIR_FICHE_OWNERSHIP",
  "RUNTIME_CACHE_ENABLED",
  "LINK_TOKEN_KEY",
  "WEBHOOK_SECRET_KEY",
  "STORAGE_DRIVER",
  "MEDIA_DIR",
] as const;
const previous = new Map(envKeys.map((k) => [k, process.env[k]]));
const noSupplied = new Map<string, Buffer>();

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05C3D2_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05c3d2_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw Error("Base locale jetable onir_ui05c3d2_test et ONIR_UI05C3D2_ALLOW_RESET=1 requis");
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.LINK_TOKEN_KEY = "e".repeat(64);
  process.env.WEBHOOK_SECRET_KEY = "f".repeat(64);
  process.env.ONIR_BUSINESS_VIEW_CHAT = "true";
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  process.env.RUNTIME_CACHE_ENABLED = "false";
  process.env.STORAGE_DRIVER = "disk";
  mediaDir = await mkdtemp(join(tmpdir(), "onir-d2-"));
  process.env.MEDIA_DIR = mediaDir;
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 6 });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
  for (const [k, v] of previous) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

async function makeScenario() {
  const a = await makeOrganization(owner, `D2 A ${randomUUID()}`);
  const b = await makeOrganization(owner, `D2 B ${randomUUID()}`);
  const c = await makeOrganization(owner, `D2 C ${randomUUID()}`);
  const userId = await makeUser(owner, `${randomUUID()}@d2.test`);
  await addMembership(owner, a, userId, "admin");
  const tokenHash = randomBytes(32).toString("hex");
  const sessionRow = (
    await owner.query<{ id: string }>(
      "INSERT INTO sessions(token_hash,user_id,active_organization_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
      [tokenHash, userId, a],
    )
  ).rows[0]!;
  const actor: Actor = { id: userId, organizationId: a, role: "admin", isSuperAdmin: false };
  const session: Session = {
    id: sessionRow.id,
    tokenHash,
    userId,
    activeOrganizationId: a,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    createdAt: new Date().toISOString(),
  };
  const deps = projectPreviewDependencies(true, runtime);
  return { a, b, c, actor, session, deps };
}

async function addPackageEvidence(key: string) {
  const tv = (
    await owner.query<{ version_id: string }>(
      "SELECT v.id AS version_id FROM visual_templates t JOIN visual_template_versions v ON v.template_id=t.id WHERE t.key=$1",
      [key],
    )
  ).rows[0]!;
  const files: [string, Buffer][] = [
    [
      "onirtech.template.json",
      Buffer.from(JSON.stringify(catalogManifest(key, functionalContracts()))),
    ],
    ["index.js", Buffer.from(ENTRY)],
  ];
  for (const [path, bytes] of files) {
    const storageKey = `${randomUUID()}.${path.endsWith(".json") ? "json" : "js"}`;
    await writeFile(join(mediaDir, storageKey), bytes, { flag: "wx" });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await owner.query(
      "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES ($1,$2,$3,$4,$5,$6)",
      [tv.version_id, path, storageKey, sha256, bytes.length, mimeByExtension(path)],
    );
  }
}

async function addAiProvider(org: string) {
  const prov = (
    await owner.query<{ id: string }>(
      "INSERT INTO ai_providers(organization_id,label,preset,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint) VALUES ($1,'p','deepseek','https://example.invalid','x','y','z','h') RETURNING id",
      [org],
    )
  ).rows[0]!;
  await owner.query(
    "INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label) VALUES ($1,$2,'deepseek-flash','m')",
    [org, prov.id],
  );
  return prov.id;
}

async function confirmAndCommit(
  deps: ReturnType<typeof projectPreviewDependencies>,
  actor: Actor,
  session: Session,
  bundle: unknown,
  supplied: Map<string, Buffer>,
  options: Partial<ProjectFinalCommitOptions> = {},
) {
  const sign = async (planHash: string) =>
    issueProjectPlanReceipt(sessionSecret(), { actor, sessionId: session.id, planHash });
  const first = await resolveProjectFinalPlan(
    deps,
    actor,
    session.id,
    JSON.stringify({ bundle, choices: [] }),
    supplied,
    sign,
  );
  if (!first.ok) throw Error(`Initial: ${JSON.stringify(first.issues)}`);
  const choices = functionalChoices(first.draft);
  const body = { bundle, basisHash: first.draft.basisHash, choices };
  const review = await resolveProjectFinalPlan(
    deps,
    actor,
    session.id,
    JSON.stringify(body),
    supplied,
    sign,
  );
  if (!review.ok || review.plan.status !== "confirmation_required")
    throw Error(`Review: ${JSON.stringify(review.ok ? review.plan : review.issues)}`);
  const confirmed = await resolveProjectFinalPlan(
    deps,
    actor,
    session.id,
    JSON.stringify({ ...body, confirmPlanHash: review.plan.planHash }),
    supplied,
    sign,
  );
  if (
    !confirmed.ok ||
    (confirmed.plan.status !== "confirmed_requires_secrets" && confirmed.plan.status !== "ready")
  )
    throw Error(`Confirmed: ${JSON.stringify(confirmed.ok ? confirmed.plan : confirmed.issues)}`);
  const rawInput = {
    bundle,
    choices,
    basisHash: first.draft.basisHash,
    planHash: review.plan.planHash,
    confirmation: confirmed.plan.confirmation,
    idempotencyKey: randomUUID(),
    secretValues: confirmed.plan.requiredSecretRefs.map((ref, i) => ({
      ref,
      value: `fixture-secret-${i}`,
    })),
  };
  const result = await commitFinalProjectPlan(runtime, actor, session, rawInput, {
    route: "bundle_import",
    ...(options.materialize ? { materialize: options.materialize } : {}),
    supplied,
  });
  return { first, review, confirmed, rawInput, result };
}

async function makeRichBundle(sc: Awaited<ReturnType<typeof makeScenario>>) {
  const f = await makeFunctionalDbFixture(owner, sc.a, sc.b, sc.c);
  const key = f.bundle.spec.dependencies.templates[0]!.key;
  await addPackageEvidence(key);
  await owner.query(
    "DELETE FROM organization_visual_templates WHERE organization_id=$1 AND template_id=(SELECT id FROM visual_templates WHERE key=$2)",
    [sc.a, key],
  );
  const providerId = await addAiProvider(sc.a);
  const s = f.bundle.spec;
  const ownerKey = `owner-${randomUUID()}`;
  const mainKey = `main-${randomUUID()}`;
  const profileKey = `profile-${randomUUID()}`;
  const model = s.dependencies.models[0]!;
  const oldKey = model.definition.key;
  const baseDef = structuredClone(model.definition);
  const baseVersionDef = structuredClone(s.dependencies.modelVersions[0]!.definition);
  model.definition.key = mainKey;
  model.ownershipPolicy = "shared";
  model.scope = { mode: "restricted", links: ["self"] };
  model.defaultScope = { mode: "restricted", links: ["self"] };
  const version = s.dependencies.modelVersions[0]!;
  version.definition.key = mainKey;
  s.businessViews[0]!.plan.plan.source.modelId = `model:${mainKey}`;
  const ownerDef = structuredClone(baseDef);
  ownerDef.key = ownerKey;
  ownerDef.label = "Réservation propriétaire";
  s.dependencies.models.push({
    ref: "reservation-owner",
    definition: ownerDef as never,
    ownershipPolicy: "owner",
    scope: { mode: "restricted", links: ["self"] },
    defaultScope: { mode: "restricted", links: ["self"] },
  });
  const ownerVersion = {
    ref: "owner-v1",
    modelRef: "reservation-owner",
    sourceVersion: 1,
    definition: { ...structuredClone(baseVersionDef), key: ownerKey },
    retrievalState: "declared",
  };
  s.dependencies.modelVersions.push(ownerVersion as never);
  const profileDef = structuredClone(baseDef);
  profileDef.key = profileKey;
  profileDef.label = "Profil client";
  s.dependencies.models.push({
    ref: "profil-client",
    definition: profileDef as never,
    ownershipPolicy: "shared",
    scope: { mode: "restricted", links: ["self"] },
    defaultScope: { mode: "none" },
  });
  s.dependencies.privacyPolicies.push({
    ref: "privacy-demo",
    titre: "Consentement",
    texte: "Démonstration fictive uniquement.",
    lien: "",
    actif: true,
  });
  s.project.registration = {
    kind: "explicit",
    approvalRequired: true,
    twoFactorRequired: true,
    profileModelRef: "profil-client",
  };
  s.project.channels.page.privacyRef = "privacy-demo";
  s.project.channels.page.identificationMode = "registered";
  s.project.ai = {
    mode: "preferred",
    preset: "deepseek",
    model: "deepseek-flash",
    required: false,
  };
  return { f, bundle: f.bundle, ownerKey, mainKey, profileKey, oldKey, providerId, key };
}

describe("C3-D2 real final plan materializer", () => {
  it("materializes a rich registered owner project with native records, views, attachments and bindings", async () => {
    const sc = await makeScenario();
    const rich = await makeRichBundle(sc);
    const { result, rawInput } = await confirmAndCommit(
      sc.deps,
      sc.actor,
      sc.session,
      rich.bundle,
      noSupplied,
    );
    expect(result).toMatchObject({
      replayed: false,
      warnings: [],
      operationCount: expect.any(Number),
    });
    expect(result.projectId).toMatch(/^[a-f0-9-]{36}$/);
    const link = (
      await owner.query<Record<string, unknown>>("SELECT * FROM chat_links WHERE id=$1", [
        result.projectId,
      ])
    ).rows[0]!;
    expect(link).toMatchObject({
      organization_id: sc.a,
      actif: false,
      registration_requires_approval: true,
      registration_two_factor_required: true,
      ai_provider_id: rich.providerId,
      ai_model: "deepseek-flash",
    });
    const ownerModel = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM fiche_collectes WHERE organization_id=$1 AND key=$2",
        [sc.a, rich.ownerKey],
      )
    ).rows[0]!;
    expect(ownerModel).toMatchObject({
      ownership_policy: "owner",
      scope_mode: "restricted",
      chat_link_ids: [result.projectId],
      default_scope_mode: "restricted",
    });
    const mainModel = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM fiche_collectes WHERE organization_id=$1 AND key=$2",
        [sc.a, rich.mainKey],
      )
    ).rows[0]!;
    expect(mainModel).toMatchObject({
      ownership_policy: "shared",
      scope_mode: "restricted",
      chat_link_ids: [result.projectId],
    });
    const profileModel = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM fiche_collectes WHERE organization_id=$1 AND key=$2",
        [sc.a, rich.profileKey],
      )
    ).rows[0]!;
    expect(profileModel).toMatchObject({
      ownership_policy: "shared",
      scope_mode: "restricted",
      chat_link_ids: [result.projectId],
    });
    expect(link.profile_model_id).toBe(profileModel.id);
    expect(
      await owner.query(
        "SELECT 1 FROM confidentialites WHERE organization_id=$1 AND titre='Consentement'",
        [sc.a],
      ),
    ).toMatchObject({ rowCount: 1 });
    const record = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM fiches WHERE organization_id=$1 AND fiche_collecte_id=$2",
        [sc.a, mainModel.id],
      )
    ).rows[0]!;
    expect(record).toMatchObject({
      fiche_key: rich.mainKey,
      scope_mode: "restricted",
      archivee: false,
    });
    expect(
      (
        await owner.query("SELECT 1 FROM fiche_chat_links WHERE fiche_id=$1 AND chat_link_id=$2", [
          record.id,
          result.projectId,
        ])
      ).rowCount,
    ).toBe(1);
    const view = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM business_views WHERE organization_id=$1",
        [sc.a],
      )
    ).rows[0]!;
    expect(view.title).toBe("Ventes");
    expect(view.status).toBe("active");
    expect(JSON.stringify(view.scope)).toContain(mainModel.id as string);
    expect(String(view.compiled_sql).length).toBeGreaterThan(0);
    const attachment = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM business_view_attachments WHERE organization_id=$1 AND chat_link_id=$2",
        [sc.a, result.projectId],
      )
    ).rows[0]!;
    expect(attachment).toMatchObject({ business_view_id: view.id, enabled: true });
    expect(
      (
        await owner.query(
          "SELECT 1 FROM template_business_view_bindings WHERE organization_id=$1 AND link_id=$2 AND attachment_id=$3",
          [sc.a, result.projectId, attachment.id],
        )
      ).rowCount,
    ).toBe(1);
    const ficheBinding = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM template_fiche_data_bindings WHERE organization_id=$1 AND chat_link_id=$2",
        [sc.a, result.projectId],
      )
    ).rows[0]!;
    expect(ficheBinding).toMatchObject({
      mode: "fiche_model",
      model_id: mainModel.id,
      contract_key: "products",
    });
    const cfg = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM chatbot_configs WHERE organization_id=$1 AND chat_link_id=$2",
        [sc.a, result.projectId],
      )
    ).rows[0]!;
    expect(cfg).toBeDefined();
    expect(JSON.stringify(cfg.config ?? cfg)).toContain(record.id as string);
    // Reused native fixture rows remain untouched.
    const oldModel = (
      await owner.query<Record<string, unknown>>("SELECT * FROM fiche_collectes WHERE id=$1", [
        rich.f.model.id,
      ])
    ).rows[0]!;
    expect(oldModel.scope_mode).toBe("global");
    expect(oldModel.chat_link_ids).toEqual([]);
    // Replay is read-only and does not duplicate anything.
    const counts = async () =>
      (
        await owner.query(
          `SELECT
      (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) links,
      (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) models,
      (SELECT count(*)::int FROM fiches WHERE organization_id=$1) records,
      (SELECT count(*)::int FROM business_views WHERE organization_id=$1) views,
      (SELECT count(*)::int FROM business_view_attachments WHERE organization_id=$1) attachments,
      (SELECT count(*)::int FROM template_business_view_bindings WHERE organization_id=$1) bv_bindings,
      (SELECT count(*)::int FROM template_fiche_data_bindings WHERE organization_id=$1) fiche_bindings,
      (SELECT count(*)::int FROM chatbot_configs WHERE organization_id=$1) configs,
      (SELECT count(*)::int FROM webhook_endpoints WHERE organization_id=$1) webhooks,
      (SELECT count(*)::int FROM webhook_deliveries WHERE organization_id=$1) deliveries,
      (SELECT count(*)::int FROM ai_usage_events WHERE organization_id=$1) ai_usage`,
          [sc.a],
        )
      ).rows[0]!;
    const after = await counts();
    const replay = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        ...rawInput,
        confirmation: { expiresAt: new Date(0).toISOString(), proof: "0".repeat(64) },
      },
      { route: "bundle_import", supplied: noSupplied },
    );
    expect(replay).toEqual({ ...result, replayed: true });
    expect(await counts()).toEqual(after);
    expect(after).toMatchObject({
      links: 1,
      records: 1,
      views: 1,
      attachments: 1,
      deliveries: 0,
      ai_usage: 0,
    });
  });

  it("refuses physical resources before any business write and rolls back the whole commit", async () => {
    const sc = await makeScenario();
    const f = await makeB3DbFixture(owner, sc.a, sc.b, sc.c, mediaDir);
    const supplied = new Map([
      [
        "logo-png",
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=",
          "base64",
        ),
      ],
    ]);
    const counts = async () =>
      (
        await owner.query(
          `SELECT
      (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) links,
      (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) models,
      (SELECT count(*)::int FROM fiches WHERE organization_id=$1) records,
      (SELECT count(*)::int FROM webhook_endpoints WHERE organization_id=$1) webhooks,
      (SELECT count(*)::int FROM chatbot_configs WHERE organization_id=$1) configs,
      (SELECT count(*)::int FROM project_final_plan_commits WHERE organization_id=$1) journal,
      (SELECT count(*)::int FROM chatbot_bundle_audit WHERE organization_id=$1) audit`,
          [sc.a],
        )
      ).rows[0]!;
    const before = await counts();
    await expect(
      confirmAndCommit(sc.deps, sc.actor, sc.session, f.bundle, supplied),
    ).rejects.toMatchObject({ status: 400 });
    expect(await counts()).toEqual(before);
  });

  it("materializes disabled webhook and deferred secret inside the transaction without network delivery", async () => {
    const sc = await makeScenario();
    const f = await makeB3DbFixture(owner, sc.a, sc.b, sc.c, mediaDir);
    delete (f.bundle.spec.dependencies.templates[0] as { packageAssetRef?: string })
      .packageAssetRef;
    f.bundle.spec.dependencies.assets = [];
    for (const surface of ["page", "widget"] as const)
      f.bundle.spec.project.channels[surface].params =
        surface === "page" ? { title: "Bienvenue" } : {};
    const { result, rawInput } = await confirmAndCommit(
      sc.deps,
      sc.actor,
      sc.session,
      f.bundle,
      noSupplied,
    );
    const link = (
      await owner.query("SELECT ai_provider_id, ai_model, actif FROM chat_links WHERE id=$1", [
        result.projectId,
      ])
    ).rows[0]!;
    expect(link).toMatchObject({
      ai_provider_id: expect.any(String),
      ai_model: "deepseek-flash",
      actif: false,
    });
    const hooks = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM webhook_endpoints WHERE organization_id=$1",
        [sc.a],
      )
    ).rows;
    expect(hooks).toHaveLength(1);
    expect(hooks[0]).toMatchObject({ enabled: false });
    expect(JSON.stringify(hooks[0])).not.toContain("fixture-secret-0");
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM webhook_deliveries WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 0 });
    expect(
      (
        await owner.query("SELECT count(*)::int n FROM ai_usage_events WHERE organization_id=$1", [
          sc.a,
        ])
      ).rows[0],
    ).toEqual({ n: 0 });
    const replay = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        ...rawInput,
        confirmation: { expiresAt: new Date(0).toISOString(), proof: "0".repeat(64) },
      },
      { route: "bundle_import" },
    );
    expect(replay.replayed).toBe(true);
  });

  it("rolls back all business writes when a late binding publication fails", async () => {
    const sc = await makeScenario();
    const rich = await makeRichBundle(sc);
    const counts = async () =>
      (
        await owner.query(
          `SELECT
      (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) links,
      (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) models,
      (SELECT count(*)::int FROM fiches WHERE organization_id=$1) records,
      (SELECT count(*)::int FROM chatbot_configs WHERE organization_id=$1) configs,
      (SELECT count(*)::int FROM business_views WHERE organization_id=$1) views,
      (SELECT count(*)::int FROM business_view_attachments WHERE organization_id=$1) attachments,
      (SELECT count(*)::int FROM template_business_view_bindings WHERE organization_id=$1) bv_bindings,
      (SELECT count(*)::int FROM template_fiche_data_bindings WHERE organization_id=$1) fiche_bindings,
      (SELECT count(*)::int FROM confidentialites WHERE organization_id=$1) privacies,
      (SELECT count(*)::int FROM project_final_plan_commits WHERE organization_id=$1) journal,
      (SELECT count(*)::int FROM chatbot_bundle_audit WHERE organization_id=$1) audit`,
          [sc.a],
        )
      ).rows[0]!;
    const before = await counts();
    await owner.query(`CREATE OR REPLACE FUNCTION d2_fail_binding() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'd2 forced late failure'; END $$ LANGUAGE plpgsql`);
    await owner.query(
      "CREATE TRIGGER d2_fail_binding BEFORE INSERT ON template_business_view_bindings FOR EACH ROW EXECUTE FUNCTION d2_fail_binding()",
    );
    try {
      await expect(
        confirmAndCommit(sc.deps, sc.actor, sc.session, rich.bundle, noSupplied),
      ).rejects.toThrow(/d2 forced late failure/);
    } finally {
      await owner.query(
        "DROP TRIGGER IF EXISTS d2_fail_binding ON template_business_view_bindings",
      );
      await owner.query("DROP FUNCTION IF EXISTS d2_fail_binding()");
    }
    expect(await counts()).toEqual(before);
  });

  it("serializes concurrent commits of the same plan with exactly one materialization", async () => {
    const sc = await makeScenario();
    const rich = await makeRichBundle(sc);
    const settled = await Promise.allSettled([
      confirmAndCommit(sc.deps, sc.actor, sc.session, rich.bundle, noSupplied),
      confirmAndCommit(sc.deps, sc.actor, sc.session, rich.bundle, noSupplied),
    ]);
    const successes = settled.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof confirmAndCommit>>> =>
        r.status === "fulfilled",
    );
    expect(successes).toHaveLength(1);
    expect(
      settled.some(
        (r) => r.status === "rejected" && (r.reason as { status?: number }).status === 409,
      ),
    ).toBe(true);
    const rows = (
      await owner.query<{ links: number; journal: number; audit: number; views: number }>(
        `SELECT
      (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) links,
      (SELECT count(*)::int FROM project_final_plan_commits WHERE organization_id=$1) journal,
      (SELECT count(*)::int FROM chatbot_bundle_audit WHERE organization_id=$1) audit,
      (SELECT count(*)::int FROM business_views WHERE organization_id=$1) views`,
        [sc.a],
      )
    ).rows[0]!;
    expect(rows).toEqual({ links: 1, journal: 1, audit: 1, views: 1 });
  });
});
