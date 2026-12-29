import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { withFicheAccess } from "@/application/fiche-access-context";
import type { PreparedMediaStorage } from "@/application/ports/prepared-media-storage";
import type { Session } from "@/application/ports/session-repository";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { ficheResourceForField } from "@/domain/fiche-resource";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { recoverProjectFinalPlanArchive } from "@/infrastructure/project-bundle/project-final-plan-archive";
import { mediaStorage, s3MediaStorage } from "@/infrastructure/storage";
import { runWebhookWorkerOnce } from "@/infrastructure/webhooks/worker";
import { s3Config, storageDriver } from "@/lib/env";
import { functionalChoices, functionalContracts } from "../helpers/project-functional";
import { makeFunctionalDbFixture } from "../helpers/project-functional-db";
import { catalogManifest, ENTRY, importedRow } from "../helpers/project-template-catalog";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

const LOCATION = "seaweedfs-4-50-local";
const S3_CONFIG = (() => {
  const config = s3Config();
  if (config === null) throw new Error("Qualification S3 exige une configuration S3 complète");
  return config;
})();
const ENDPOINT_URL = new URL(S3_CONFIG.endpoint);
if (
  process.env.ONIR_UI05C3D3_S3_ALLOW_RESET !== "1" ||
  !["127.0.0.1", "localhost"].includes(ENDPOINT_URL.hostname) ||
  !S3_CONFIG.bucket.startsWith("onir-ui05c3d3-s3-")
)
  throw new Error(
    "Qualification S3 locale jetable requise (endpoint loopback, bucket onir-ui05c3d3-s3-*, ONIR_UI05C3D3_S3_ALLOW_RESET=1)",
  );

let owner: Pool;
let runtime: Pool;
let tempDir = "";
const envKeys = [
  "SESSION_SECRET",
  "ONIR_BUSINESS_VIEW_CHAT",
  "ONIR_FICHE_OWNERSHIP",
  "RUNTIME_CACHE_ENABLED",
  "LINK_TOKEN_KEY",
  "WEBHOOK_SECRET_KEY",
  "STORAGE_DRIVER",
  "STORAGE_LOCATION_ID",
] as const;
const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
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

const admin = new S3Client({
  endpoint: S3_CONFIG.endpoint,
  region: S3_CONFIG.region,
  forcePathStyle: S3_CONFIG.forcePathStyle,
  credentials: {
    accessKeyId: S3_CONFIG.accessKeyId,
    secretAccessKey: S3_CONFIG.secretAccessKey,
  },
});

async function listKeys(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const result = await admin.send(
      new ListObjectsV2Command({
        Bucket: S3_CONFIG.bucket,
        Prefix: prefix,
        ContinuationToken: token,
      }),
    );
    for (const item of result.Contents ?? []) if (item.Key) keys.push(item.Key);
    token = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (token !== undefined);
  return keys.sort();
}

const orgKeys = (org: string) => listKeys(`orgs/${org}/`);

async function waitForOrgKeys(
  org: string,
  predicate: (keys: string[]) => boolean,
  timeoutMs = 3_000,
): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  let keys = await orgKeys(org);
  while (!predicate(keys) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    keys = await orgKeys(org);
  }
  return keys;
}

async function getObjectBytes(key: string): Promise<Buffer> {
  const response = await admin.send(new GetObjectCommand({ Bucket: S3_CONFIG.bucket, Key: key }));
  const body = response.Body as { transformToByteArray?: () => Promise<Uint8Array> };
  if (typeof body?.transformToByteArray !== "function") throw new Error("Corps S3 illisible");
  return Buffer.from(await body.transformToByteArray());
}

async function emptyBucket(): Promise<void> {
  const keys = await listKeys("");
  for (let index = 0; index < keys.length; index += 500) {
    const batch = keys.slice(index, index + 500);
    if (batch.length === 0) continue;
    await admin.send(
      new DeleteObjectsCommand({
        Bucket: S3_CONFIG.bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
    );
  }
}

async function ensureBucket(): Promise<void> {
  try {
    await admin.send(new HeadBucketCommand({ Bucket: S3_CONFIG.bucket }));
  } catch {
    await admin.send(new CreateBucketCommand({ Bucket: S3_CONFIG.bucket }));
  }
}

async function makeAssetFixture(a: string, b: string, c: string) {
  const f = await makeFunctionalDbFixture(owner, a, b, c);
  const key = f.bundle.spec.dependencies.templates[0]!.key;
  const extras = { ...functionalContracts(), params: customParams };
  const raw = catalogManifest(key, extras);
  const normalized = importedRow(key, {}, extras);
  const version = (
    await owner.query<{ id: string }>(
      "SELECT v.id FROM visual_templates t JOIN visual_template_versions v ON v.template_id=t.id WHERE t.key=$1",
      [key],
    )
  ).rows[0]!;
  await owner.query("UPDATE visual_template_versions SET manifest=$2::jsonb WHERE id=$1", [
    version.id,
    JSON.stringify(normalized.manifest),
  ]);
  const files: [string, Buffer, string][] = [
    ["onirtech.template.json", Buffer.from(JSON.stringify(raw)), "application/json"],
    ["index.js", Buffer.from(ENTRY), "application/octet-stream"],
  ];
  for (const [path, bytes, contentType] of files) {
    const storedKey = await mediaStorage().save({
      data: bytes,
      contentType,
      organizationId: undefined,
      namespace: undefined,
      customExtension: undefined,
    } as never);
    await owner.query(
      "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES ($1,$2,$3,$4,$5,$6)",
      [version.id, path, storedKey, sha(bytes), bytes.length, mimeByExtension(path)],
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
  return { f, key, providerId: provider.id };
}

async function makeScenario() {
  const a = await makeOrganization(owner, `D3S3 A ${randomUUID()}`);
  const b = await makeOrganization(owner, `D3S3 B ${randomUUID()}`);
  const c = await makeOrganization(owner, `D3S3 C ${randomUUID()}`);
  const userId = await makeUser(owner, `${randomUUID()}@d3s3.test`);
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

async function makeRichAssetBundle(sc: Awaited<ReturnType<typeof makeScenario>>) {
  const fixture = await makeAssetFixture(sc.a, sc.b, sc.c);
  const { f, key, providerId } = fixture;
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
  ).push({ name: "photo", label: "Photo", type: "image", required: false });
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
  return {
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

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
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
    process.env.ONIR_UI05C3D3_S3_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05c3d3_s3_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw Error(
      "Base locale jetable onir_ui05c3d3_s3_test et ONIR_UI05C3D3_S3_ALLOW_RESET=1 requis",
    );
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.LINK_TOKEN_KEY = "e".repeat(64);
  process.env.WEBHOOK_SECRET_KEY = "f".repeat(64);
  process.env.ONIR_BUSINESS_VIEW_CHAT = "true";
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  process.env.RUNTIME_CACHE_ENABLED = "false";
  process.env.STORAGE_DRIVER = "s3";
  process.env.STORAGE_LOCATION_ID = LOCATION;
  if (storageDriver() !== "s3") throw new Error("Driver S3 non actif");
  await ensureBucket();
  tempDir = await mkdtemp(join(tmpdir(), "onir-d3-s3-"));
  owner = await setupDb();
  runtime = new Pool({
    connectionString: testDatabaseUrl(),
    options: "-c role=onir_app",
    max: 8,
  });
});

afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  await emptyBucket().catch(() => undefined);
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("C3-D3 SeaweedFS S3 qualification (real native S3 driver)", () => {
  it("imports assets into S3, verifies bytes/SHA256 and preserves them after commit", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const result = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      { bundle: rich.bundle, ...raw },
      { route: "bundle_import", supplied: rich.supplied },
    );
    expect(result.projectId).toMatch(/^[a-f0-9-]{36}$/);
    const link = (
      await owner.query<Record<string, unknown>>("SELECT * FROM chat_links WHERE id=$1", [
        result.projectId,
      ])
    ).rows[0]!;
    const page = link.visual_template_params as Record<string, unknown>;
    expect(page.logo).toMatch(/^\/api\/template-param-assets\/[0-9a-f-]{36}$/);
    const paramId = String(page.logo).split("/").pop()!;
    const param = (
      await owner.query<{ storage_key: string }>(
        "SELECT storage_key FROM template_param_assets WHERE id=$1 AND organization_id=$2",
        [paramId, sc.a],
      )
    ).rows[0]!;
    const paramBytes = await getObjectBytes(param.storage_key);
    expect(paramBytes.equals(png2)).toBe(true);
    expect(sha(paramBytes)).toBe(sha(png2));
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
    const photoKey = String(record.data.photo);
    expect(photoKey).toMatch(new RegExp(`^orgs/${sc.a}/fiche-resources/.+\\.png$`));
    const resource = (
      await owner.query<{ storage_key: string; size_bytes: string }>(
        "SELECT storage_key, size_bytes::text AS size_bytes FROM fiche_resources WHERE organization_id=$1 AND storage_key=$2",
        [sc.a, photoKey],
      )
    ).rows[0]!;
    expect(Number(resource.size_bytes)).toBe(png.length);
    const stored = await s3MediaStorage(S3_CONFIG).read(photoKey, "fiche-resource");
    expect(stored?.data.equals(png)).toBe(true);
    expect(sha(stored!.data)).toBe(sha(png));
    const keys = await orgKeys(sc.a);
    expect(keys).toEqual([param.storage_key, photoKey].sort());
    expect(keys.every((key) => key.startsWith(`orgs/${sc.a}/`))).toBe(true);
    const op = (
      await owner.query<{ state: string; storage_location_id: string }>(
        "SELECT state, storage_location_id FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op).toMatchObject({ state: "committed", storage_location_id: LOCATION });
    // A worker tick after commit must never delete committed objects.
    await runWebhookWorkerOnce(runtime);
    expect(await orgKeys(sc.a)).toEqual(keys);
    const replay = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      { bundle: rich.bundle, ...raw },
      { route: "bundle_import", supplied: rich.supplied },
    );
    expect(replay).toMatchObject({ projectId: result.projectId, replayed: true });
    expect(await orgKeys(sc.a)).toEqual(keys);
  });

  it("rolls back PostgreSQL and deletes S3 objects on audit failure", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const countsBefore = await orgCounts(sc.a);
    await owner.query(`CREATE OR REPLACE FUNCTION d3s3_fail_audit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'd3s3 audit failure'; END $$ LANGUAGE plpgsql`);
    await owner.query(
      "CREATE TRIGGER d3s3_fail_audit BEFORE INSERT ON chatbot_bundle_audit FOR EACH ROW EXECUTE FUNCTION d3s3_fail_audit()",
    );
    try {
      await expect(
        commitFinalProjectPlan(
          runtime,
          sc.actor,
          sc.session,
          { bundle: rich.bundle, ...raw },
          { route: "bundle_import", supplied: rich.supplied },
        ),
      ).rejects.toThrow(/d3s3 audit failure/);
    } finally {
      await owner.query("DROP TRIGGER IF EXISTS d3s3_fail_audit ON chatbot_bundle_audit");
      await owner.query("DROP FUNCTION IF EXISTS d3s3_fail_audit()");
    }
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(await orgKeys(sc.a)).toEqual([]);
    const op = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("cleaned");
  });

  it("cleans the remote S3 object when the PUT response is uncertain", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const countsBefore = await orgCounts(sc.a);
    const real = mediaStorage();
    const uncertain: PreparedMediaStorage = {
      ...real,
      async putPrepared(object, data) {
        await real.putPrepared(object, data);
        throw new Error("réponse S3 perdue après écriture distante");
      },
    };
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        { bundle: rich.bundle, ...raw },
        { route: "bundle_import", supplied: rich.supplied, storage: uncertain },
      ),
    ).rejects.toThrow(/réponse S3 perdue/);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect(await orgKeys(sc.a)).toEqual([]);
    const op = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(op.state).toBe("cleaned");
  });

  it("recovers from a real SIGKILL during S3 PUT automatically via the existing worker without orphans", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const countsBefore = await orgCounts(sc.a);
    const work = await mkdtemp(join(tmpdir(), "onir-d3-s3-child-"));
    const configPath = join(work, "config.json");
    await writeFile(
      configPath,
      JSON.stringify({
        databaseUrl: testDatabaseUrl(),
        mediaDir: tempDir,
        storageKind: "s3",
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
    expect((await waitForOrgKeys(sc.a, (keys) => keys.length > 0)).length).toBeGreaterThan(0);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const mid = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(mid.state).not.toBe("cleaned");
    // Automatic recovery through the existing application worker (no manual recover call).
    await runWebhookWorkerOnce(runtime);
    expect(await waitForOrgKeys(sc.a, (keys) => keys.length === 0)).toEqual([]);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    const finalOp = (
      await owner.query<{ state: string }>(
        "SELECT state FROM project_final_plan_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [sc.a, raw.idempotencyKey],
      )
    ).rows[0]!;
    expect(finalOp.state).toBe("cleaned");
  });

  it("blocks cleanup on wrong destination without deleting remote objects and resumes after fix", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const countsBefore = await orgCounts(sc.a);
    const real = mediaStorage();
    const changed: PreparedMediaStorage = {
      ...real,
      async putPrepared(object, data) {
        await real.putPrepared(object, data);
        await owner.query(
          "UPDATE project_final_plan_archive_operations SET storage_location_id='autre-destination' WHERE organization_id=$1 AND idempotency_key=$2",
          [sc.a, raw.idempotencyKey],
        );
        throw new Error("PUT S3 échoué après changement de destination");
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
    ).rejects.toThrow(/changement de destination/);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
    expect((await orgKeys(sc.a)).length).toBe(1);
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
    });
    expect(blocked.outcome).toBe("blocked_destination");
    expect((await orgKeys(sc.a)).length).toBe(1);
    expect(
      (
        await owner.query<{ state: string }>(
          "SELECT state FROM project_final_plan_archive_operations WHERE id=$1",
          [op.id],
        )
      ).rows[0]?.state,
    ).toBe(op.state);
    await owner.query(
      "UPDATE project_final_plan_archive_operations SET storage_location_id=$2 WHERE id=$1",
      [op.id, LOCATION],
    );
    const cleaned = await recoverProjectFinalPlanArchive(runtime, {
      organizationId: sc.a,
      idempotencyKey: raw.idempotencyKey,
    });
    expect(cleaned.outcome).toBe("cleaned");
    expect(await orgKeys(sc.a)).toEqual([]);
    expect(await orgCounts(sc.a)).toEqual(countsBefore);
  });

  it("isolates S3 resources across tenants and keeps objects after lost-response replay and concurrency", async () => {
    const sc = await makeScenario();
    const rich = await makeRichAssetBundle(sc);
    const raw = await confirmRaw(sc.deps, sc.actor, sc.session, rich.bundle, rich.supplied);
    const result = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      { bundle: rich.bundle, ...raw },
      { route: "bundle_import", supplied: rich.supplied },
    );
    const keys = await orgKeys(sc.a);
    expect(keys).toHaveLength(2);
    expect(keys.every((key) => key.startsWith(`orgs/${sc.a}/`))).toBe(true);
    expect(await readChatLinkForBundle(runtime, sc.a, result.projectId)).not.toBeNull();
    expect(await readChatLinkForBundle(runtime, sc.b, result.projectId)).toBeNull();
    expect(await readChatLinkForBundle(runtime, sc.c, result.projectId)).toBeNull();
    const resourceRow = (
      await owner.query<{ storage_key: string }>(
        "SELECT storage_key FROM fiche_resources WHERE organization_id=$1",
        [sc.a],
      )
    ).rows[0]!;
    expect(ficheResourceForField(resourceRow.storage_key, sc.b, "image")).toBeNull();
    expect(ficheResourceForField(resourceRow.storage_key, sc.a, "image")?.key).toBe(
      resourceRow.storage_key,
    );
    const visibleResources = async (org: string) => {
      const client = await runtime.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [org]);
        const rows = await client.query("SELECT 1 FROM fiche_resources WHERE storage_key=$1", [
          resourceRow.storage_key,
        ]);
        await client.query("COMMIT");
        return rows.rowCount;
      } finally {
        client.release();
      }
    };
    expect(await visibleResources(sc.a)).toBe(1);
    expect(await visibleResources(sc.b)).toBe(0);
    expect(await visibleResources(sc.c)).toBe(0);

    // Same-plan concurrency + lost COMMIT response + idempotent replay.
    const sc2 = await makeScenario();
    const rich2 = await makeRichAssetBundle(sc2);
    const raw2 = await confirmRaw(sc2.deps, sc2.actor, sc2.session, rich2.bundle, rich2.supplied);
    const raw2b = { ...raw2, idempotencyKey: randomUUID() };
    const settled = await Promise.allSettled([
      commitFinalProjectPlan(
        runtime,
        sc2.actor,
        sc2.session,
        { bundle: rich2.bundle, ...raw2 },
        { route: "bundle_import", supplied: rich2.supplied },
      ),
      commitFinalProjectPlan(
        runtime,
        sc2.actor,
        sc2.session,
        { bundle: rich2.bundle, ...raw2b },
        { route: "bundle_import", supplied: rich2.supplied },
      ),
    ]);
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await orgKeys(sc2.a)).toHaveLength(2);
    const winnerRaw = settled[0]?.status === "fulfilled" ? raw2 : raw2b;
    const replay = await commitFinalProjectPlan(
      runtime,
      sc2.actor,
      sc2.session,
      { bundle: rich2.bundle, ...winnerRaw },
      { route: "bundle_import", supplied: rich2.supplied },
    );
    expect(replay.replayed).toBe(true);
    expect(await orgKeys(sc2.a)).toHaveLength(2);

    const sc3 = await makeScenario();
    const rich3 = await makeRichAssetBundle(sc3);
    const raw3 = await confirmRaw(sc3.deps, sc3.actor, sc3.session, rich3.bundle, rich3.supplied);
    await expect(
      commitFinalProjectPlan(
        commitResponseLostPool(runtime),
        sc3.actor,
        sc3.session,
        { bundle: rich3.bundle, ...raw3 },
        { route: "bundle_import", supplied: rich3.supplied },
      ),
    ).rejects.toThrow(/Réponse COMMIT perdue/);
    expect(await orgKeys(sc3.a)).toHaveLength(2);
    const replay3 = await commitFinalProjectPlan(
      runtime,
      sc3.actor,
      sc3.session,
      { bundle: rich3.bundle, ...raw3 },
      { route: "bundle_import", supplied: rich3.supplied },
    );
    expect(replay3.replayed).toBe(true);
    expect(await orgKeys(sc3.a)).toHaveLength(2);
    await runWebhookWorkerOnce(runtime);
    expect(await orgKeys(sc3.a)).toHaveLength(2);
  });
});
