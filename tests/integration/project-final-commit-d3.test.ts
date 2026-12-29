import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { withFicheAccess } from "@/application/fiche-access-context";
import type { PreparedMediaStorage } from "@/application/ports/prepared-media-storage";
import type { Session } from "@/application/ports/session-repository";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { ficheResourceForField } from "@/domain/fiche-resource";
import { writeBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { invalidateImportCommitCache } from "@/infrastructure/chatbot-bundle/commit-cache-invalidation";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import {
  openProjectArchiveWriterLock,
  recoverProjectFinalPlanArchive,
} from "@/infrastructure/project-bundle/project-final-plan-archive";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { runWebhookWorkerOnce } from "@/infrastructure/webhooks/worker";
import type { RuntimeCacheConfig } from "@/lib/env";
import {
  functionalChoices,
  functionalContracts,
  functionalModel,
} from "../helpers/project-functional";
import { makeFunctionalDbFixture } from "../helpers/project-functional-db";
import { catalogManifest, ENTRY, importedRow } from "../helpers/project-template-catalog";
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
  "STORAGE_LOCATION_ID",
] as const;
const previous = new Map(envKeys.map((k) => [k, process.env[k]]));
const noSupplied = new Map<string, Buffer>();
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=",
  "base64",
);
const png2 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=",
  "base64",
);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const customParams = [
  { key: "title", label: "Titre", type: "string", default: "Bienvenue" },
  { key: "logo", label: "Logo", type: "image", default: "" },
  { key: "banner", label: "Bannière", type: "image", default: "" },
];

async function makeAssetFixture(a: string, b: string, c: string) {
  const f = await makeFunctionalDbFixture(owner, a, b, c);
  const key = f.bundle.spec.dependencies.templates[0]!.key;
  const extras = { ...functionalContracts(), params: customParams };
  const raw = catalogManifest(key, extras);
  const normalized = importedRow(key, {}, extras);
  const model = normalized.manifest;
  const version = (
    await owner.query<{ id: string }>(
      "SELECT v.id FROM visual_templates t JOIN visual_template_versions v ON v.template_id=t.id WHERE t.key=$1",
      [key],
    )
  ).rows[0]!;
  await owner.query("UPDATE visual_template_versions SET manifest=$2::jsonb WHERE id=$1", [
    version.id,
    JSON.stringify(model),
  ]);
  const files: [string, Buffer][] = [
    ["onirtech.template.json", Buffer.from(JSON.stringify(raw))],
    ["index.js", Buffer.from(ENTRY)],
  ];
  for (const [path, bytes] of files) {
    const storageKey = `${randomUUID()}.${path.endsWith(".json") ? "json" : "js"}`;
    await writeFile(join(mediaDir, storageKey), bytes, { flag: "wx" });
    await owner.query(
      "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES ($1,$2,$3,$4,$5,$6)",
      [version.id, path, storageKey, sha(bytes), bytes.length, mimeByExtension(path)],
    );
  }
  await owner.query(
    "DELETE FROM organization_visual_templates WHERE organization_id=$1 AND template_id=(SELECT id FROM visual_templates WHERE key=$2)",
    [a, key],
  );
  const provider = (
    await owner.query<{ id: string }>(
      "INSERT INTO ai_providers(organization_id,label,preset,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint) VALUES ($1,'p','deepseek','https://example.invalid','x','y','z','h') RETURNING id",
      [a],
    )
  ).rows[0]!;
  await owner.query(
    "INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label) VALUES ($1,$2,'deepseek-flash','m')",
    [a, provider.id],
  );
  return { f, key, providerId: provider.id, packageFiles: files };
}

async function makeScenario() {
  const a = await makeOrganization(owner, `D3 A ${randomUUID()}`);
  const b = await makeOrganization(owner, `D3 B ${randomUUID()}`);
  const c = await makeOrganization(owner, `D3 C ${randomUUID()}`);
  const userId = await makeUser(owner, `${randomUUID()}@d3.test`);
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

async function makeRichAssetBundle(
  sc: Awaited<ReturnType<typeof makeScenario>>,
  options: { packageAsset?: boolean } = {},
) {
  const fixture = await makeAssetFixture(sc.a, sc.b, sc.c);
  const { f, key, providerId, packageFiles } = fixture;
  const s = f.bundle.spec;
  const ownerKey = `owner-${randomUUID()}`;
  const mainKey = `main-${randomUUID()}`;
  const profileKey = `profile-${randomUUID()}`;
  const model = s.dependencies.models[0]!;
  const baseDef = structuredClone(model.definition);
  const baseVersionDef = structuredClone(s.dependencies.modelVersions[0]!.definition);
  (baseDef.fields as { name: string; label: string; type: string; required: boolean }[]).push({
    name: "photo",
    label: "Photo",
    type: "image",
    required: false,
  });
  model.definition.key = mainKey;
  (
    model.definition.fields as { name: string; label: string; type: string; required: boolean }[]
  ).push({
    name: "photo",
    label: "Photo",
    type: "image",
    required: false,
  });
  model.ownershipPolicy = "shared";
  model.scope = { mode: "restricted", links: ["self"] };
  model.defaultScope = { mode: "restricted", links: ["self"] };
  s.dependencies.modelVersions[0]!.definition.key = mainKey;
  (
    s.dependencies.modelVersions[0]!.definition.fields as {
      name: string;
      label: string;
      type: string;
      required: boolean;
    }[]
  ).push({
    name: "photo",
    label: "Photo",
    type: "image",
    required: false,
  });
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
  s.dependencies.modelVersions.push({
    ref: "owner-v1",
    modelRef: "reservation-owner",
    sourceVersion: 1,
    definition: { ...structuredClone(baseVersionDef), key: ownerKey },
    retrievalState: "declared",
  } as never);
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
  s.project.channels.page.params = { title: "Bienvenue", logo: { $asset: "logo-png" } };
  s.project.channels.widget.params = {};
  s.project.ai = {
    mode: "preferred",
    preset: "deepseek",
    model: "deepseek-flash",
    required: false,
  };
  s.records[0]!.data = {
    ...(s.records[0]!.data as Record<string, unknown>),
    photo: { $asset: "photo-png" },
  };
  s.dependencies.assets = [
    {
      ref: "photo-png",
      kind: "fiche_resource",
      fileName: "photo.png",
      mime: "image/png",
      sizeBytes: png.length,
      sha256: sha(png),
      archivePath: "assets/photo.png",
    },
    {
      ref: "logo-png",
      kind: "template_param",
      fileName: "logo.png",
      mime: "image/png",
      sizeBytes: png2.length,
      sha256: sha(png2),
      archivePath: "assets/logo.png",
    },
  ];
  if (options.packageAsset) {
    const archiveFiles = new Map(packageFiles.map(([path, bytes]) => [path, bytes]));
    const archiveBytes = writeBundleTemplateZip(archiveFiles);
    s.dependencies.templates[0]!.packageAssetRef = "package-file";
    s.dependencies.assets.push({
      ref: "package-file",
      kind: "template_package",
      fileName: "template.zip",
      mime: "application/zip",
      sizeBytes: archiveBytes.length,
      sha256: sha(archiveBytes),
      archivePath: "templates/template.zip",
    });
    return {
      fixture,
      bundle: f.bundle,
      mainKey,
      ownerKey,
      profileKey,
      providerId,
      key,
      supplied: new Map([
        ["photo-png", png],
        ["logo-png", png2],
        ["package-file", archiveBytes],
      ]),
    };
  }
  return {
    fixture,
    bundle: f.bundle,
    mainKey,
    ownerKey,
    profileKey,
    providerId,
    key,
    supplied: new Map([
      ["photo-png", png],
      ["logo-png", png2],
    ]),
  };
}

function cloneBundleWithFreshModelKeys(bundle: unknown): unknown {
  const parsed = structuredClone(bundle) as {
    spec: { dependencies: { models: { definition: { key: string } }[] } };
  };
  const replacements = new Map<string, string>();
  for (const model of parsed.spec.dependencies.models) {
    const oldKey = model.definition.key;
    if (!oldKey.match(/^(main|owner|profile)-/)) continue;
    replacements.set(oldKey, `${oldKey.split("-")[0]}-${randomUUID()}`);
  }
  let text = JSON.stringify(parsed);
  for (const [oldKey, newKey] of replacements) text = text.replaceAll(oldKey, newKey);
  return JSON.parse(text) as unknown;
}

async function confirmRaw(
  deps: ReturnType<typeof projectPreviewDependencies>,
  actor: Actor,
  session: Session,
  bundle: unknown,
  supplied: Map<string, Buffer>,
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
  return {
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
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(path)));
    else out.push(path);
  }
  return out.sort();
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function failNextFinalConnectPool(pool: Pool): Pool {
  let commitPendingSeen = false;
  let failed = false;
  return {
    options: pool.options,
    async connect() {
      if (commitPendingSeen && !failed) {
        failed = true;
        throw new Error("final connection acquisition failed");
      }
      const client = await pool.connect();
      return new Proxy(client, {
        get(target, property) {
          if (property === "query") {
            return async (...args: unknown[]) => {
              const text = args[0];
              const result = await (target.query as (...a: unknown[]) => Promise<unknown>)(...args);
              if (typeof text === "string" && text.includes("SET state='commit_pending'"))
                commitPendingSeen = true;
              return result;
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as typeof client;
    },
  } as unknown as Pool;
}

function faultStorage(
  options: { failPutAt?: number; failRemoveAt?: number } = {},
): PreparedMediaStorage {
  const base = diskMediaStorage(mediaDir);
  let puts = 0;
  let removes = 0;
  return {
    ...base,
    async putPrepared(object, data) {
      puts += 1;
      if (options.failPutAt === puts) throw new Error("PUT physique simulé en panne");
      return base.putPrepared(object, data);
    },
    async remove(key, namespace) {
      removes += 1;
      if (options.failRemoveAt === removes) throw new Error("Compensation interrompue simulée");
      return base.remove(key, namespace);
    },
  };
}

async function orgCounts(org: string) {
  return (
    await owner.query<Record<string, number>>(
      `SELECT
        (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) AS links,
        (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) AS models,
        (SELECT count(*)::int FROM fiches WHERE organization_id=$1) AS records,
        (SELECT count(*)::int FROM business_views WHERE organization_id=$1) AS views,
        (SELECT count(*)::int FROM business_view_attachments WHERE organization_id=$1) AS attachments,
        (SELECT count(*)::int FROM template_business_view_bindings WHERE organization_id=$1) AS bv_bindings,
        (SELECT count(*)::int FROM template_fiche_data_bindings WHERE organization_id=$1) AS fiche_bindings,
        (SELECT count(*)::int FROM chatbot_configs WHERE organization_id=$1) AS configs,
        (SELECT count(*)::int FROM confidentialites WHERE organization_id=$1) AS privacies,
        (SELECT count(*)::int FROM fiche_resources WHERE organization_id=$1) AS resources,
        (SELECT count(*)::int FROM template_param_assets WHERE organization_id=$1) AS params,
        (SELECT count(*)::int FROM project_final_plan_commits WHERE organization_id=$1) AS commits,
        (SELECT count(*)::int FROM chatbot_bundle_audit WHERE organization_id=$1) AS audits`,
      [org],
    )
  ).rows[0]!;
}

async function addHiddenOwnerFiche(org: string, sizeBytes: number): Promise<void> {
  const link = (
    await owner.query<{ id: string }>(
      "INSERT INTO chat_links(organization_id,token_hash,type,label,identification_mode) VALUES($1,$2,'standard','Quota privé','registered') RETURNING id",
      [org, randomUUID()],
    )
  ).rows[0]!;
  const model = (
    await owner.query<{ id: string }>(
      `INSERT INTO fiche_collectes(organization_id,key,label,fields,ownership_policy)
       VALUES($1,'private-quota','Privé',$2::jsonb,'owner') RETURNING id`,
      [
        org,
        JSON.stringify([
          { name: "nom", label: "Nom", type: "text", required: true },
          { name: "sizeBytes", label: "Taille", type: "number", required: true },
        ]),
      ],
    )
  ).rows[0]!;
  const alice = (
    await owner.query<{ id: string }>(
      "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES('Alice','physique',$1,$2,$3) RETURNING id",
      [`alice-${randomUUID()}@d3.test`, org, link.id],
    )
  ).rows[0]!;
  await owner.query(
    "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
    [org, alice.id, link.id],
  );
  const fiches = pgFicheRepository(runtime);
  await withFicheAccess(
    { kind: "registered", organizationId: org, linkId: link.id, appUserId: alice.id },
    () =>
      fiches.create(org, {
        conversationId: null,
        appUserId: null,
        createdBy: null,
        ficheCollecteId: model.id,
        ficheKey: "private-quota",
        scopeMode: "global",
        data: { nom: "Privé", sizeBytes },
      }),
  );
}

function commitResponseLostPool(pool: Pool): Pick<Pool, "connect"> {
  return {
    async connect() {
      const client = await pool.connect();
      let projectCommitInserted = false;
      return new Proxy(client, {
        get(target, property) {
          if (property === "query") {
            return async (...args: unknown[]) => {
              const text = args[0];
              const result = await (target.query as (...a: unknown[]) => Promise<unknown>)(...args);
              if (typeof text === "string" && /INSERT INTO project_final_plan_commits/i.test(text))
                projectCommitInserted = true;
              if (projectCommitInserted && typeof text === "string" && /^\s*COMMIT\b/i.test(text))
                throw new Error("Réponse COMMIT perdue après acquittement réel");
              return result;
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as typeof client;
    },
  };
}

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05C3D3_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05c3d3_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw Error("Base locale jetable onir_ui05c3d3_test et ONIR_UI05C3D3_ALLOW_RESET=1 requis");
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.LINK_TOKEN_KEY = "e".repeat(64);
  process.env.WEBHOOK_SECRET_KEY = "f".repeat(64);
  process.env.ONIR_BUSINESS_VIEW_CHAT = "true";
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  process.env.RUNTIME_CACHE_ENABLED = "false";
  process.env.STORAGE_DRIVER = "disk";
  process.env.STORAGE_LOCATION_ID = "local-disk";
  mediaDir = await mkdtemp(join(tmpdir(), "onir-d3-"));
  process.env.MEDIA_DIR = mediaDir;
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 8 });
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

describe("C3-D3 physical materialization, journal and recovery", () => {
  it("imports real assets, replaces $asset markers with native references and verifies bytes", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const filesBefore = await listFiles(mediaDir);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const result = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        bundle: rich.bundle,
        ...raw,
      },
      { route: "bundle_import", supplied: rich.supplied },
    );
    expect(result.projectId).toMatch(/^[a-f0-9-]{36}$/);
    expect(result.warnings).toEqual([]);
    const link = (
      await owner.query<Record<string, unknown>>("SELECT * FROM chat_links WHERE id=$1", [
        result.projectId,
      ])
    ).rows[0]!;
    const page = link.visual_template_params as Record<string, unknown>;
    expect(page.logo).toMatch(/^\/api\/template-param-assets\/[0-9a-f-]{36}$/);
    expect(JSON.stringify(page)).not.toContain("$asset");
    const paramId = String(page.logo).split("/").pop()!;
    const param = (
      await owner.query<{ storage_key: string; mime: string; size_bytes: number }>(
        "SELECT storage_key, mime, size_bytes FROM template_param_assets WHERE id=$1 AND organization_id=$2",
        [paramId, sc.a],
      )
    ).rows[0]!;
    const paramStored = await diskMediaStorage(mediaDir).read(param.storage_key);
    expect(paramStored?.data.equals(png2)).toBe(true);
    expect(sha(paramStored!.data)).toBe(sha(png2));
    expect(paramStored!.data.length).toBe(png2.length);
    const main = (
      await owner.query<{ id: string }>(
        "SELECT id FROM fiche_collectes WHERE organization_id=$1 AND key=$2",
        [sc.a, rich.mainKey],
      )
    ).rows[0]!;
    const record = (
      await owner.query<{ id: string; data: Record<string, unknown> }>(
        "SELECT id, data FROM fiches WHERE organization_id=$1 AND fiche_collecte_id=$2",
        [sc.a, main.id],
      )
    ).rows[0]!;
    expect(JSON.stringify(record.data)).not.toContain("$asset");
    const photoKey = String(record.data.photo);
    expect(photoKey).toMatch(new RegExp(`^orgs/${sc.a}/fiche-resources/.+\\.png$`));
    const resource = (
      await owner.query<{ storage_key: string; size_bytes: string }>(
        "SELECT storage_key, size_bytes::text AS size_bytes FROM fiche_resources WHERE organization_id=$1 AND storage_key=$2",
        [sc.a, photoKey],
      )
    ).rows[0]!;
    expect(Number(resource.size_bytes)).toBe(png.length);
    const photoStored = await diskMediaStorage(mediaDir).read(photoKey, "fiche-resource");
    expect(photoStored?.data.equals(png)).toBe(true);
    expect(sha(photoStored!.data)).toBe(sha(png));
    const filesAfter = await listFiles(mediaDir);
    const created = filesAfter.filter((file) => !filesBefore.includes(file));
    expect(created).toHaveLength(2);
    expect(
      created.some((file) => file.endsWith(`/fiche-resources/${photoKey.split("/").pop()}`)),
    ).toBe(true);
    const op = (
      await owner.query<{ id: string; state: string; project_id: string }>(
        "SELECT id, state, project_id FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op).toMatchObject({ state: "committed", project_id: result.projectId });
    const objs = (
      await owner.query<{ state: string; precheck_absent: boolean }>(
        "SELECT state, precheck_absent FROM project_final_plan_archive_objects WHERE operation_id=$1 ORDER BY ordinal",
        [op.id],
      )
    ).rows;
    expect(objs).toEqual([
      { state: "verified", precheck_absent: true },
      { state: "verified", precheck_absent: true },
    ]);
    // Replay after lost response returns the committed result without new files or rows.
    const replay = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        bundle: rich.bundle,
        ...raw,
      },
      { route: "bundle_import", supplied: rich.supplied },
    );
    expect(replay).toMatchObject({ ...result, replayed: true });
    expect(await listFiles(mediaDir)).toEqual(filesAfter);
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_archive_operations WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 1 });
  });

  it("verifies exact local reused package without new physical PUT and refuses tampered local package", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc, { packageAsset: true });
    const filesBefore = await listFiles(mediaDir);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const result = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        bundle: rich.bundle,
        ...raw,
      },
      { route: "bundle_import", supplied: rich.supplied },
    );
    const filesAfter = await listFiles(mediaDir);
    const created = filesAfter.filter((file) => !filesBefore.includes(file));
    expect(created).toHaveLength(2);
    expect(created.some((file) => file.endsWith(".zip"))).toBe(false);
    const op = (
      await owner.query<{ id: string; state: string }>(
        "SELECT id, state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("committed");
    const objectCount = (
      await owner.query<{ n: number }>(
        "SELECT count(*)::int n FROM project_final_plan_archive_objects WHERE operation_id=$1",
        [op.id],
      )
    ).rows[0]!;
    expect(objectCount.n).toBe(2);
    expect(
      (await owner.query("SELECT 1 FROM chat_links WHERE id=$1", [result.projectId])).rowCount,
    ).toBe(1);

    const tampered = await makeScenario();
    const richT = await makeRichAssetBundle(tampered, { packageAsset: true });
    const asset = (
      await owner.query<{ storage_key: string }>(
        "SELECT a.storage_key FROM visual_template_assets a JOIN visual_template_versions v ON v.id=a.version_id JOIN visual_templates t ON t.id=v.template_id WHERE t.key=$1 AND a.path='index.js'",
        [richT.key],
      )
    ).rows[0]!;
    const rawT = await confirmRaw(
      tampered.deps,
      tampered.actor,
      tampered.session,
      richT.bundle,
      richT.supplied,
    );
    await writeFile(join(mediaDir, asset.storage_key), Buffer.from("broken package"));
    await expect(
      commitFinalProjectPlan(
        runtime,
        tampered.actor,
        tampered.session,
        {
          bundle: richT.bundle,
          ...rawT,
        },
        { route: "bundle_import", supplied: richT.supplied },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (
        await owner.query("SELECT count(*)::int n FROM chat_links WHERE organization_id=$1", [
          tampered.a,
        ])
      ).rows[0],
    ).toEqual({ n: 0 });
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_archive_operations WHERE organization_id=$1",
          [tampered.a],
        )
      ).rows[0],
    ).toEqual({ n: 0 });
  });

  it("cleans previous PUTs when a physical PUT fails before PostgreSQL materialization", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        {
          bundle: rich.bundle,
          ...raw,
        },
        {
          route: "bundle_import",
          supplied: rich.supplied,
          storage: faultStorage({ failPutAt: 2 }),
        },
      ),
    ).rejects.toThrow(/PUT physique simulé en panne/);
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const op = (
      await owner.query<{ id: string; state: string }>(
        "SELECT id, state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("cleaned");
    const objs = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_objects WHERE operation_id=$1 ORDER BY ordinal",
        [op.id],
      )
    ).rows;
    expect(objs.map((o) => o.state)).toEqual(["absent", "absent"]);
  });

  it("rolls back PostgreSQL business writes on a late native failure and removes uploaded objects", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    await owner.query(`CREATE OR REPLACE FUNCTION d3_fail_late() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'd3 late binding failure'; END $$ LANGUAGE plpgsql`);
    await owner.query(
      "CREATE TRIGGER d3_fail_late BEFORE INSERT ON template_business_view_bindings FOR EACH ROW EXECUTE FUNCTION d3_fail_late()",
    );
    try {
      await expect(
        commitFinalProjectPlan(
          runtime,
          sc.actor,
          sc.session,
          {
            bundle: rich.bundle,
            ...raw,
          },
          { route: "bundle_import", supplied: rich.supplied },
        ),
      ).rejects.toThrow(/d3 late binding failure/);
    } finally {
      await owner.query("DROP TRIGGER IF EXISTS d3_fail_late ON template_business_view_bindings");
      await owner.query("DROP FUNCTION IF EXISTS d3_fail_late()");
    }
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const op = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("cleaned");
  });

  it("rolls back and compensates when audit insertion fails after all business writes", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    await owner.query(`CREATE OR REPLACE FUNCTION d3_fail_audit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'd3 audit failure'; END $$ LANGUAGE plpgsql`);
    await owner.query(
      "CREATE TRIGGER d3_fail_audit BEFORE INSERT ON chatbot_bundle_audit FOR EACH ROW EXECUTE FUNCTION d3_fail_audit()",
    );
    try {
      await expect(
        commitFinalProjectPlan(
          runtime,
          sc.actor,
          sc.session,
          {
            bundle: rich.bundle,
            ...raw,
          },
          { route: "bundle_import", supplied: rich.supplied },
        ),
      ).rejects.toThrow(/d3 audit failure/);
    } finally {
      await owner.query("DROP TRIGGER IF EXISTS d3_fail_audit ON chatbot_bundle_audit");
      await owner.query("DROP FUNCTION IF EXISTS d3_fail_audit()");
    }
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
          [sc.a, raw.idempotencyKey],
        )
      ).rows[0]?.state,
    ).toBe("cleaned");
  });

  it("resumes an interrupted compensation through durable recovery", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    await owner.query(`CREATE OR REPLACE FUNCTION d3_fail_audit2() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'd3 audit failure 2'; END $$ LANGUAGE plpgsql`);
    await owner.query(
      "CREATE TRIGGER d3_fail_audit2 BEFORE INSERT ON chatbot_bundle_audit FOR EACH ROW EXECUTE FUNCTION d3_fail_audit2()",
    );
    try {
      await expect(
        commitFinalProjectPlan(
          runtime,
          sc.actor,
          sc.session,
          {
            bundle: rich.bundle,
            ...raw,
          },
          {
            route: "bundle_import",
            supplied: rich.supplied,
            storage: faultStorage({ failRemoveAt: 1 }),
          },
        ),
      ).rejects.toThrow(/d3 audit failure 2/);
    } finally {
      await owner.query("DROP TRIGGER IF EXISTS d3_fail_audit2 ON chatbot_bundle_audit");
      await owner.query("DROP FUNCTION IF EXISTS d3_fail_audit2()");
    }
    expect(await listFiles(mediaDir)).not.toEqual(filesBefore);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
          [sc.a, raw.idempotencyKey],
        )
      ).rows[0]?.state,
    ).toBe("cleanup_pending");
    const recovered = await recoverProjectFinalPlanArchive(runtime, {
      organizationId: sc.a,
      idempotencyKey: raw.idempotencyKey,
      storage: diskMediaStorage(mediaDir),
    });
    expect(recovered.outcome).toBe("cleaned");
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
          [sc.a, raw.idempotencyKey],
        )
      ).rows[0]?.state,
    ).toBe("cleaned");
  });

  it("rechecks exact storage quota including owner data hidden from the RLS preview snapshot", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    await addHiddenOwnerFiche(sc.a, 100);
    await owner.query("UPDATE organizations SET max_storage_bytes=200 WHERE id=$1", [sc.a]);
    // The runtime preview cannot see the owner fiche, so its lower bound passes.
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        {
          bundle: rich.bundle,
          ...raw,
        },
        { route: "bundle_import", supplied: rich.supplied },
      ),
    ).rejects.toMatchObject({ status: 413 });
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_archive_operations WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 0 });
  });

  it("enforces the exact quota under concurrent commits so only one physical materialization survives", async () => {
    const sc = await makeScenario();
    const rich1 = await makeRichAssetBundle(sc);
    // Keep the exact template installed so both concurrent plans remain stable.
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) SELECT $1,id FROM visual_templates WHERE key=$2 ON CONFLICT DO NOTHING",
      [sc.a, rich1.key],
    );
    const rich2Bundle = cloneBundleWithFreshModelKeys(rich1.bundle);
    await owner.query("UPDATE organizations SET max_storage_bytes=150 WHERE id=$1", [sc.a]);
    const raw1 = await confirmRaw(sc.deps, sc.actor, sc.session, rich1.bundle, rich1.supplied);
    const raw2 = await confirmRaw(sc.deps, sc.actor, sc.session, rich2Bundle, rich1.supplied);
    const filesBefore = await listFiles(mediaDir);
    const settled = await Promise.allSettled([
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        { bundle: rich1.bundle, ...raw1 },
        { route: "bundle_import", supplied: rich1.supplied },
      ),
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        { bundle: rich2Bundle, ...raw2 },
        { route: "bundle_import", supplied: rich1.supplied },
      ),
    ]);
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (!rejected) throw new Error("Une des deux commits concurrentes devait échouer");
    expect([409, 413]).toContain((rejected.reason as { status?: number }).status);
    const filesAfter = await listFiles(mediaDir);
    const created = filesAfter.filter((file) => !filesBefore.includes(file));
    expect(created).toHaveLength(2);
    expect(
      (await owner.query("SELECT count(*)::int n FROM chat_links WHERE organization_id=$1", [sc.a]))
        .rows[0],
    ).toEqual({ n: 1 });
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_commits WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    expect(
      (
        await owner.query("SELECT count(*)::int n FROM fiche_resources WHERE organization_id=$1", [
          sc.a,
        ])
      ).rows[0],
    ).toEqual({ n: 1 });
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM template_param_assets WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    const ops = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 ORDER BY created_at",
        [sc.a],
      )
    ).rows.map((r) => r.state);
    expect(ops.every((state) => state === "committed" || state === "cleaned")).toBe(true);
  });

  it("recovers after a real hard process interruption during the first PUT", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    const work = await mkdtemp(join(tmpdir(), "onir-d3-child-"));
    const configPath = join(work, "config.json");
    await writeFile(
      configPath,
      JSON.stringify({
        databaseUrl: testDatabaseUrl(),
        mediaDir,
        actor: sc.actor,
        session: sc.session,
        rawInput: { bundle: rich.bundle, ...raw },
        supplied: [...rich.supplied].map(([ref, bytes]) => ({
          ref,
          data: bytes.toString("base64"),
        })),
      }),
    );
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(process.cwd(), "tests/helpers/d3-interrupt-child.ts"), configPath],
      {
        cwd: process.cwd(),
        env: { ...process.env, TEST_DATABASE_URL: testDatabaseUrl() },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => child.on("exit", (code, signal) => resolve({ code, signal })),
    );
    await rm(work, { recursive: true, force: true });
    expect(exit.signal, `code=${exit.code} stderr=${stderr}`).toBe("SIGKILL");
    const mid = (
      await owner.query<{ id: string; state: string }>(
        "SELECT id, state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(mid.state).toBe("prepared");
    expect(await listFiles(mediaDir)).not.toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const recovered = await recoverProjectFinalPlanArchive(runtime, {
      organizationId: sc.a,
      idempotencyKey: raw.idempotencyKey,
      storage: diskMediaStorage(mediaDir),
    });
    expect(recovered.outcome).toBe("cleaned");
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_operations WHERE id=$1",
          [mid.id],
        )
      ).rows[0]?.state,
    ).toBe("cleaned");
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_archive_operations WHERE organization_id=$1 AND state NOT IN ('committed','cleaned')",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 0 });
  });

  it("keeps files and allows idempotent replay when COMMIT succeeds but its response is lost", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    await expect(
      commitFinalProjectPlan(
        commitResponseLostPool(runtime),
        sc.actor,
        sc.session,
        {
          bundle: rich.bundle,
          ...raw,
        },
        { route: "bundle_import", supplied: rich.supplied },
      ),
    ).rejects.toThrow(/Réponse COMMIT perdue/);
    const filesAfter = await listFiles(mediaDir);
    expect(filesAfter.filter((file) => !filesBefore.includes(file))).toHaveLength(2);
    const op = (
      await owner.query<{ id: string; state: string; project_id: string }>(
        "SELECT id, state, project_id FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("committed");
    const committed = (
      await owner.query<{ project_id: string }>(
        "SELECT project_id FROM project_final_plan_commits WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(committed.project_id).toBe(op.project_id);
    const replay = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        bundle: rich.bundle,
        ...raw,
      },
      { route: "bundle_import", supplied: rich.supplied },
    );
    expect(replay).toMatchObject({ projectId: op.project_id, replayed: true });
    expect(await listFiles(mediaDir)).toEqual(filesAfter);
    expect(
      (await owner.query("SELECT count(*)::int n FROM chat_links WHERE organization_id=$1", [sc.a]))
        .rows[0],
    ).toEqual({ n: 1 });
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_commits WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    const recovered = await recoverProjectFinalPlanArchive(runtime, {
      organizationId: sc.a,
      idempotencyKey: raw.idempotencyKey,
      storage: diskMediaStorage(mediaDir),
    });
    expect(recovered.outcome).toBe("already_committed");
    expect(await listFiles(mediaDir)).toEqual(filesAfter);
  });

  it("isolates created storage and private owner records across tenants and Alice/Bob", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const result = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        bundle: rich.bundle,
        ...raw,
      },
      { route: "bundle_import", supplied: rich.supplied },
    );
    const ownerModel = (
      await owner.query<{ id: string }>(
        "SELECT id FROM fiche_collectes WHERE organization_id=$1 AND key=$2",
        [sc.a, rich.ownerKey],
      )
    ).rows[0]!;
    const param = (
      await owner.query<{ id: string; storage_key: string }>(
        "SELECT id, storage_key FROM template_param_assets WHERE organization_id=$1",
        [sc.a],
      )
    ).rows[0]!;
    const resource = (
      await owner.query<{ storage_key: string }>(
        "SELECT storage_key FROM fiche_resources WHERE organization_id=$1",
        [sc.a],
      )
    ).rows[0]!;
    const makeUserOnLink = async (name: string) => {
      const row = (
        await owner.query<{ id: string }>(
          "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES($1,'physique',$2,$3,$4) RETURNING id",
          [name, `${name}-${randomUUID()}@d3.test`, sc.a, result.projectId],
        )
      ).rows[0]!;
      await owner.query(
        "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
        [sc.a, row.id, result.projectId],
      );
      return row.id;
    };
    const alice = await makeUserOnLink("Alice");
    const bob = await makeUserOnLink("Bob");
    const fiches = pgFicheRepository(runtime);
    const createPrivate = (userId: string, label: string) =>
      withFicheAccess(
        { kind: "registered", organizationId: sc.a, linkId: result.projectId, appUserId: userId },
        () =>
          fiches.create(sc.a, {
            conversationId: null,
            appUserId: null,
            createdBy: null,
            ficheCollecteId: ownerModel.id,
            ficheKey: rich.ownerKey,
            scopeMode: "global",
            data: { nom: label, prix: 1, description: `secret-${label}` },
          }),
      );
    const aliceFiche = await createPrivate(alice, "Alice");
    const bobFiche = await createPrivate(bob, "Bob");
    const visible = async (userId: string, org: string, link: string) => {
      const client = await runtime.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [org]);
        await client.query(
          "SELECT set_config('app.fiche_access','registered',true), set_config('app.fiche_app_user_id',$1,true), set_config('app.fiche_link_id',$2,true)",
          [userId, link],
        );
        const rows = await client.query<{ id: string }>(
          "SELECT id FROM fiches WHERE organization_id=$1 AND fiche_collecte_id=$2",
          [org, ownerModel.id],
        );
        await client.query("COMMIT");
        return rows.rows.map((r) => r.id);
      } finally {
        client.release();
      }
    };
    expect(await visible(alice, sc.a, result.projectId)).toEqual([aliceFiche.id]);
    expect(await visible(bob, sc.a, result.projectId)).toEqual([bobFiche.id]);
    expect(await visible(alice, sc.b, result.projectId)).toEqual([]);
    const resourceVisible = async (org: string) => {
      const client = await runtime.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [org]);
        const resources = await client.query("SELECT 1 FROM fiche_resources WHERE storage_key=$1", [
          resource.storage_key,
        ]);
        await client.query("COMMIT");
        return resources.rowCount;
      } finally {
        client.release();
      }
    };
    expect(await readChatLinkForBundle(runtime, sc.a, result.projectId)).not.toBeNull();
    expect(await readChatLinkForBundle(runtime, sc.b, result.projectId)).toBeNull();
    expect(await readChatLinkForBundle(runtime, sc.c, result.projectId)).toBeNull();
    expect(await resourceVisible(sc.a)).toBe(1);
    expect(await resourceVisible(sc.b)).toBe(0);
    expect(await resourceVisible(sc.c)).toBe(0);
    expect(param.storage_key.startsWith(`orgs/${sc.a}/`)).toBe(true);
    expect(resource.storage_key.startsWith(`orgs/${sc.a}/fiche-resources/`)).toBe(true);
    expect(ficheResourceForField(resource.storage_key, sc.b, "image")).toBeNull();
    expect(ficheResourceForField(resource.storage_key, sc.a, "image")?.key).toBe(
      resource.storage_key,
    );
  });

  it("invalidates shared cache only after commit across two nodes and never on rollback; cache failure keeps commit", async () => {
    const cacheConfig = (prefix: string): RuntimeCacheConfig => ({
      enabled: true,
      url: undefined,
      centralUrl: "redis://127.0.0.1:56392",
      prefix,
      configTtlMs: 60_000,
      linkConfigTtlMs: 30_000,
      modelTtlMs: 300_000,
      modelEnabled: true,
      modelWarmEnabled: false,
      hotLinks: 0,
      warmIntervalMs: 300_000,
    });
    const busPrefix = `d3bus:${randomUUID()}`;
    const busA = new RuntimeCache(cacheConfig(busPrefix));
    const busB = new RuntimeCache(cacheConfig(busPrefix));
    const disconnect = (cache: RuntimeCache) => {
      const internal = cache as unknown as {
        local?: { disconnect: () => void };
        central?: { disconnect: () => void };
        subscriber?: { disconnect: () => void };
      };
      internal.local?.disconnect();
      internal.central?.disconnect();
      internal.subscriber?.disconnect();
    };
    await new Promise((resolve) => setTimeout(resolve, 250));
    try {
      const scFail = await makeScenario();
      const richFail = await makeRichAssetBundle(scFail);
      const rawFail = await confirmRaw(
        scFail.deps,
        scFail.actor,
        scFail.session,
        richFail.bundle,
        richFail.supplied,
      );
      const filesBefore = await listFiles(mediaDir);
      const countsBefore = await orgCounts(scFail.a);
      const rollbackKey = busA.key("model-meta", scFail.a, "rollback");
      await busA.setJson(rollbackKey, { ghost: true }, 60_000);
      await busB.setJson(rollbackKey, { ghost: true }, 60_000);
      const invalidated: string[] = [];
      const recorder = {
        prefixFor: (...parts: string[]) => busA.prefixFor(...parts),
        invalidatePrefix: async (prefix: string) => {
          invalidated.push(prefix);
          await busA.invalidatePrefix(prefix);
        },
      };
      await owner.query(`CREATE OR REPLACE FUNCTION d3_fail_cache() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'd3 cache rollback'; END $$ LANGUAGE plpgsql`);
      await owner.query(
        "CREATE TRIGGER d3_fail_cache BEFORE INSERT ON chatbot_bundle_audit FOR EACH ROW EXECUTE FUNCTION d3_fail_cache()",
      );
      try {
        await expect(
          commitFinalProjectPlan(
            runtime,
            scFail.actor,
            scFail.session,
            {
              bundle: richFail.bundle,
              ...rawFail,
            },
            {
              route: "bundle_import",
              supplied: richFail.supplied,
              cache: recorder,
            },
          ),
        ).rejects.toThrow(/d3 cache rollback/);
      } finally {
        await owner.query("DROP TRIGGER IF EXISTS d3_fail_cache ON chatbot_bundle_audit");
        await owner.query("DROP FUNCTION IF EXISTS d3_fail_cache()");
      }
      expect(invalidated).toEqual([]);
      expect(await listFiles(mediaDir)).toEqual(filesBefore);
      expect(await orgCounts(scFail.a)).toEqual(countsBefore);
      await expect(busB.getJson(rollbackKey)).resolves.toEqual({ ghost: true });

      const sc = await makeScenario();
      const rich = await makeRichAssetBundle(sc);
      const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
      const visibleKey = busA.key("model-meta", sc.a, "visible");
      await busA.setJson(visibleKey, { stale: true }, 60_000);
      await busB.setJson(visibleKey, { stale: true }, 60_000);
      const successInvalidated: string[] = [];
      const recorderSuccess = {
        prefixFor: (...parts: string[]) => busA.prefixFor(...parts),
        invalidatePrefix: async (prefix: string) => {
          successInvalidated.push(prefix);
          await busA.invalidatePrefix(prefix);
        },
      };
      const result = await commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        {
          bundle: rich.bundle,
          ...raw,
        },
        {
          route: "bundle_import",
          supplied: rich.supplied,
          cache: recorderSuccess,
        },
      );
      expect(successInvalidated).toContain(busA.prefixFor("link-config", sc.a, result.projectId));
      expect(successInvalidated).toContain(busA.prefixFor("model-meta", sc.a));
      let cleared = false;
      for (let i = 0; i < 30; i += 1) {
        if ((await busB.getJson(visibleKey)) === null) {
          cleared = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(cleared).toBe(true);
      expect(
        (await owner.query("SELECT 1 FROM chat_links WHERE id=$1", [result.projectId])).rowCount,
      ).toBe(1);

      const scBroken = await makeScenario();
      const richBroken = await makeRichAssetBundle(scBroken);
      const rawBroken = await confirmRaw(
        scBroken.deps,
        scBroken.actor,
        scBroken.session,
        richBroken.bundle,
        richBroken.supplied,
      );
      const broken = {
        prefixFor: (...parts: string[]) => busA.prefixFor(...parts),
        invalidatePrefix: async () => {
          throw new Error("cache node unavailable");
        },
      };
      const resultBroken = await commitFinalProjectPlan(
        runtime,
        scBroken.actor,
        scBroken.session,
        {
          bundle: richBroken.bundle,
          ...rawBroken,
        },
        {
          route: "bundle_import",
          supplied: richBroken.supplied,
          cache: broken,
        },
      );
      expect(
        (await owner.query("SELECT 1 FROM chat_links WHERE id=$1", [resultBroken.projectId]))
          .rowCount,
      ).toBe(1);
      expect(
        (await owner.query("SELECT 1 FROM fiche_resources WHERE organization_id=$1", [scBroken.a]))
          .rowCount,
      ).toBe(1);
    } finally {
      for (const cache of [busA, busB]) disconnect(cache);
    }
  });

  it("never overwrites or deletes a preexisting storage object and allows retry after a cleaned failure", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    const base = diskMediaStorage(mediaDir);
    let removed = 0;
    const collision: PreparedMediaStorage = {
      ...base,
      existsPrepared: async () => true,
      putPrepared: async () => {
        throw new Error("PUT ne doit pas être tenté sur un objet existant");
      },
      remove: async () => {
        removed += 1;
      },
    };
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        {
          bundle: rich.bundle,
          ...raw,
        },
        { route: "bundle_import", supplied: rich.supplied, storage: collision },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(removed).toBe(0);
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const op1 = (
      await owner.query<{ id: string; state: string }>(
        "SELECT id, state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op1.state).toBe("cleaned");
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_objects WHERE operation_id=$1 ORDER BY ordinal",
          [op1.id],
        )
      ).rows.map((o) => o.state),
    ).toEqual(["planned", "planned"]);

    // Retry the exact same request after a different cleaned PUT failure.
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        {
          bundle: rich.bundle,
          ...raw,
        },
        {
          route: "bundle_import",
          supplied: rich.supplied,
          storage: faultStorage({ failPutAt: 2 }),
        },
      ),
    ).rejects.toThrow(/PUT physique simulé en panne/);
    const retry = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        bundle: rich.bundle,
        ...raw,
      },
      { route: "bundle_import", supplied: rich.supplied },
    );
    expect(retry.projectId).toMatch(/^[a-f0-9-]{36}$/);
    const op2 = (
      await owner.query<{ id: string; state: string; project_id: string }>(
        "SELECT id, state, project_id FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op2).toMatchObject({ id: op1.id, state: "committed", project_id: retry.projectId });
    expect(
      (
        await owner.query(
          "SELECT count(*)::int n FROM project_final_plan_archive_operations WHERE organization_id=$1",
          [sc.a],
        )
      ).rows[0],
    ).toEqual({ n: 1 });
    expect((await listFiles(mediaDir)).filter((file) => !filesBefore.includes(file))).toHaveLength(
      2,
    );
    expect(
      (await owner.query("SELECT count(*)::int n FROM chat_links WHERE organization_id=$1", [sc.a]))
        .rows[0],
    ).toEqual({ n: 1 });
  });

  it("keeps the organization lock free while a physical PUT is suspended", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const base = diskMediaStorage(mediaDir);
    const entered = deferred();
    const resume = deferred();
    const storage: PreparedMediaStorage = {
      ...base,
      async putPrepared(object, data) {
        entered.resolve();
        await resume.promise;
        return base.putPrepared(object, data);
      },
    };
    const pending = commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      { bundle: rich.bundle, ...raw },
      { route: "bundle_import", supplied: rich.supplied, storage },
    );
    await Promise.race([
      entered.promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("PUT not started")), 5_000),
      ),
    ]);
    const second = await runtime.connect();
    let acquired = false;
    try {
      await second.query("BEGIN");
      await second.query("SELECT set_config('app.organization_id',$1,true)", [sc.a]);
      await second.query("SET LOCAL lock_timeout='1000ms'");
      const locked = await second.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
        sc.a,
      ]);
      acquired = locked.rowCount === 1;
      await second.query("ROLLBACK");
    } finally {
      resume.resolve();
      second.release();
    }
    expect(acquired).toBe(true);
    const result = await pending;
    expect(result.projectId).toMatch(/^[a-f0-9-]{36}$/);
  });

  it("releases the archive advisory lock and compensates when final connection acquisition fails", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    await expect(
      commitFinalProjectPlan(
        failNextFinalConnectPool(runtime),
        sc.actor,
        sc.session,
        { bundle: rich.bundle, ...raw },
        { route: "bundle_import", supplied: rich.supplied },
      ),
    ).rejects.toThrow(/final connection acquisition failed/);
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const op = (
      await owner.query<{ id: string; state: string }>(
        "SELECT id, state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("cleaned");
    const lock = await openProjectArchiveWriterLock(runtime, op.id);
    await lock.release();
  });

  it("does not deadlock with a bounded pool of one connection under concurrent commits", async () => {
    const sc = await makeScenario();
    const rich1 = await makeRichAssetBundle(sc);
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) SELECT $1,id FROM visual_templates WHERE key=$2 ON CONFLICT DO NOTHING",
      [sc.a, rich1.key],
    );
    const rich2Bundle = cloneBundleWithFreshModelKeys(rich1.bundle);
    const raw1 = await confirmRaw(sc.deps, sc.actor, sc.session, rich1.bundle, rich1.supplied);
    const raw2 = await confirmRaw(sc.deps, sc.actor, sc.session, rich2Bundle, rich1.supplied);
    const bounded = new Pool({
      connectionString: testDatabaseUrl(),
      options: "-c role=onir_app",
      max: 1,
    });
    try {
      const started = Date.now();
      const settled = await Promise.race([
        Promise.allSettled([
          commitFinalProjectPlan(
            bounded,
            sc.actor,
            sc.session,
            { bundle: rich1.bundle, ...raw1 },
            { route: "bundle_import", supplied: rich1.supplied },
          ),
          commitFinalProjectPlan(
            bounded,
            sc.actor,
            sc.session,
            { bundle: rich2Bundle, ...raw2 },
            { route: "bundle_import", supplied: rich1.supplied },
          ),
        ]),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("bounded pool deadlock")), 20_000),
        ),
      ]);
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(settled.some((r) => r.status === "fulfilled")).toBe(true);
    } finally {
      await bounded.end();
    }
  });

  it("blocks cleanup and keeps inventory when storage destination is wrong or unknown", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const base = diskMediaStorage(mediaDir);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    const changed: PreparedMediaStorage = {
      ...base,
      async putPrepared(object, data) {
        await base.putPrepared(object, data);
        await owner.query(
          "UPDATE project_final_plan_archive_operations SET storage_location_id='autre-destination' WHERE organization_id=$1 AND idempotency_key=$2",
          [sc.a, raw.idempotencyKey],
        );
        throw new Error("PUT failed after destination change");
      },
    };
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        { bundle: rich.bundle, ...raw },
        { route: "bundle_import", supplied: rich.supplied, storage: changed },
      ),
    ).rejects.toThrow(/PUT failed after destination change/);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(await listFiles(mediaDir)).not.toEqual(filesBefore);
    const op = (
      await owner.query<{ id: string; state: string }>(
        "SELECT id, state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).not.toBe("cleaned");
    const blocked = await recoverProjectFinalPlanArchive(runtime, {
      organizationId: sc.a,
      idempotencyKey: raw.idempotencyKey,
      storage: base,
    });
    expect(blocked.outcome).toBe("blocked_destination");
    expect(await listFiles(mediaDir)).not.toEqual(filesBefore);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_operations WHERE id=$1",
          [op.id],
        )
      ).rows[0]?.state,
    ).toBe(op.state);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_objects WHERE operation_id=$1 ORDER BY ordinal",
          [op.id],
        )
      ).rows.map((o) => o.state),
    ).not.toContain("absent");
    await owner.query(
      "UPDATE project_final_plan_archive_operations SET storage_location_id='local-disk' WHERE id=$1",
      [op.id],
    );
    const cleaned = await recoverProjectFinalPlanArchive(runtime, {
      organizationId: sc.a,
      idempotencyKey: raw.idempotencyKey,
      storage: base,
    });
    expect(cleaned.outcome).toBe("cleaned");
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect((await orgCounts(sc.a)).records).toBe(countsBefore.records);
  });

  it("recovers a SIGKILLed operation automatically through the existing periodic worker", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const filesBefore = await listFiles(mediaDir);
    const countsBefore = await orgCounts(sc.a);
    const work = await mkdtemp(join(tmpdir(), "onir-d3-worker-child-"));
    const configPath = join(work, "config.json");
    await writeFile(
      configPath,
      JSON.stringify({
        databaseUrl: testDatabaseUrl(),
        mediaDir,
        actor: sc.actor,
        session: sc.session,
        rawInput: { bundle: rich.bundle, ...raw },
        supplied: [...rich.supplied].map(([ref, bytes]) => ({
          ref,
          data: bytes.toString("base64"),
        })),
      }),
    );
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(process.cwd(), "tests/helpers/d3-interrupt-child.ts"), configPath],
      {
        cwd: process.cwd(),
        env: { ...process.env, TEST_DATABASE_URL: testDatabaseUrl() },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => child.on("exit", (code, signal) => resolve({ code, signal })),
    );
    await rm(work, { recursive: true, force: true });
    expect(exit.signal, stderr).toBe("SIGKILL");
    expect(await listFiles(mediaDir)).not.toEqual(filesBefore);
    // No manual recover call: the existing application worker tick drains the
    // durable queue automatically.
    await runWebhookWorkerOnce(runtime);
    expect(await listFiles(mediaDir)).toEqual(filesBefore);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const op = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("cleaned");
  });
});
