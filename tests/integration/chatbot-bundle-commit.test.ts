import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import { parsePreviewInput } from "@/application/use-cases/chatbot-bundle/preview-import";
import { exportChatbotSnapshot } from "@/infrastructure/chatbot-bundle/export-snapshot";
import { commitBundleImport } from "@/infrastructure/chatbot-bundle/import-commit-transaction";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import { issuePreviewReceipt } from "@/infrastructure/chatbot-bundle/preview-receipt";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { pgWebhookEndpointRepository } from "@/infrastructure/db/webhook-endpoint-repository";
import { addMembership, makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let actor: Actor;
let org: string;
let sessionTokenHash: string;
let sessionId: string;
const definition = {
  key: "commit-model",
  label: "Commit model",
  description: "",
  intent: "",
  fields: [{ name: "name", label: "Name", type: "text" as const, required: false }],
  statuses: [],
  renderTemplate: "# Test",
  instructions: "",
};
function manifest() {
  return {
    format: "onir.chatbot-bundle",
    formatVersion: 1,
    metadata: { name: "Commit test" },
    chatbot: {
      label: "Commit test",
      type: "standard",
      expiresAt: null,
      activationRequested: true,
      userStateEnabled: false,
      quotas: { maxFiches: null, maxTokens: null, tokenResetMode: "manual", tokenResetDays: null },
      ai: { mode: "inherit" },
      channels: {
        page: {
          enabled: true,
          identificationMode: "anonymous",
          templateRef: null,
          privacyRef: null,
          theme: {},
          params: {},
          widgetConfig: {},
        },
        widget: {
          enabled: false,
          identificationMode: "anonymous",
          templateRef: null,
          privacyRef: null,
          theme: {},
          params: {},
          widgetConfig: {},
        },
      },
      config: {
        mission: "inform",
        behaviorMode: "expert",
        collectionMode: "ai",
        systemPrompt: "Répondre simplement.",
        simple: {
          role: "Assistant",
          objective: "Informer",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        },
        replyMaxTokens: 400,
        fallback: { enabled: false, intro: "", questions: [], showCollectionForm: false },
        fiches: [],
        informationSources: { dataSources: { models: {} } },
      },
    },
    dependencies: {
      templates: [],
      models: [
        {
          ref: "commit-model",
          definition,
          scope: { mode: "global" },
          defaultScope: { mode: "none" },
        },
      ],
      modelVersions: [],
      privacyPolicies: [],
      assets: [],
      recordReferences: [],
      secrets: [],
    },
    records: [],
    bindings: [],
    webhooks: [],
  };
}
function previewRequest(document = manifest(), webhookOptions: Record<string, unknown> = {}) {
  return parsePreviewInput({
    bundle: JSON.stringify(document),
    bindingOptions: {},
    dataOptions: {},
    webhookOptions,
  });
}
async function makeCommitRequest(idempotencyKey = randomUUID(), document = manifest()) {
  const preview = await previewChatbotSnapshot(pool, actor, previewRequest(document));
  if (!preview.ok || preview.status !== "ready") throw new Error(JSON.stringify(preview));
  const confirmation = issuePreviewReceipt(sessionSecret(), {
    actor,
    sessionId,
    planHash: preview.planHash,
  });
  return parseCommitImportInput({
    ...previewRequest(document),
    planHash: preview.planHash,
    confirmation,
    idempotencyKey,
    secretValues: [],
  });
}
// Narrow normalizer for this fixture: seven distinct auth types, no assets or
// records, and one referenced model. Never ignore business fields or arbitrary
// strings. The exporter allocates webhook/slot refs in DB enumeration order.
type RoundTripHook = {
  ref: string;
  auth: { type: string } & Record<string, unknown>;
  headers: Record<string, unknown>[];
  queryParams: Record<string, unknown>[];
} & Record<string, unknown>;
type RoundTripDocument = {
  chatbot: { activationRequested: boolean };
  dependencies: { secrets: { ref: string; label: string }[] };
  webhooks: RoundTripHook[];
};

function readRoundTripDocument(text: string): RoundTripDocument {
  const parsed = parseBundle(text);
  if (!parsed.ok) throw new Error("Round-trip export failed B01 validation");
  return parsed.bundle as RoundTripDocument;
}

function normalizedRoundTrip(text: string): string {
  const document = readRoundTripDocument(text);
  const byHook = new Map(document.webhooks.map((hook) => [hook.ref, hook.auth.type]));
  expect(byHook.size).toBe(7);
  expect(new Set(byHook.values()).size).toBe(7);
  const refs = new Map<string, string>();
  for (const slot of document.dependencies.secrets) {
    const separator = slot.label.indexOf(" : ");
    const authType = byHook.get(slot.label.slice(0, separator));
    if (separator < 0 || authType === undefined) throw new Error("Unexpected slot label");
    const canonical = `${authType}:${slot.label.slice(separator + 3)}`;
    refs.set(slot.ref, canonical);
    slot.ref = canonical;
    slot.label = canonical;
  }
  expect(new Set(refs.values()).size).toBe(refs.size);
  const rewrite = (item: Record<string, unknown>, keys: string[]) => {
    for (const key of keys) {
      if (!Object.hasOwn(item, key)) continue;
      const value = item[key];
      const canonical = typeof value === "string" ? refs.get(value) : undefined;
      if (canonical === undefined) throw new Error("Unexpected slot reference");
      item[key] = canonical;
    }
  };
  for (const hook of document.webhooks) {
    hook.ref = hook.auth.type;
    rewrite(hook, ["urlRef", "bodyTemplateRef"]);
    rewrite(hook.auth, [
      "tokenRef",
      "usernameRef",
      "passwordRef",
      "keyRef",
      "secretRef",
      "tokenUrlRef",
      "clientIdRef",
      "clientSecretRef",
    ]);
    for (const entry of [...hook.headers, ...hook.queryParams]) rewrite(entry, ["secretRef"]);
  }
  document.webhooks.sort((a, b) => a.ref.localeCompare(b.ref));
  document.dependencies.secrets.sort((a, b) => a.ref.localeCompare(b.ref));
  return canonicalBundleJson(document);
}

async function qualifyWebhookRoundTrip(sourceLinkId: string, sourceSecrets: string[]) {
  const options = { acknowledgeSensitiveContent: true, includeWebhooks: true };
  const noStorage = (): never => {
    throw new Error("No storage access expected");
  };
  const first = await exportChatbotSnapshot(pool, actor, sourceLinkId, options, noStorage);
  const source = readRoundTripDocument(first.text);
  expect(source.chatbot.activationRequested).toBe(false);
  expect(source.webhooks).toHaveLength(7);
  for (const secret of sourceSecrets) expect(first.text).not.toContain(secret);
  expect(first.text).not.toContain("roundTrip");
  expect(first.text).not.toContain(sourceLinkId);
  const targetOrg = await makeOrganization(pool, "Round-trip target");
  const targetUser = await makeUser(pool, "round-trip-target@example.test");
  await addMembership(pool, targetOrg, targetUser);
  const targetActor: Actor = {
    id: targetUser,
    organizationId: targetOrg,
    role: "admin",
    isSuperAdmin: false,
  };
  const tokenHash = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
  const sessionRow = await pool.query<{ id: string }>(
    "INSERT INTO sessions (token_hash, user_id, active_organization_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour') RETURNING id",
    [tokenHash, targetUser, targetOrg],
  );
  const targetSession = {
    id: sessionRow.rows[0]?.id ?? "",
    tokenHash,
    userId: targetUser,
    activeOrganizationId: targetOrg,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    createdAt: new Date().toISOString(),
  };
  expect(targetSession.id).not.toBe("");
  const previewInput = parsePreviewInput({
    bundle: first.text,
    webhookOptions: { reviewWebhookRefs: source.webhooks.map((hook) => hook.ref) },
  });
  const preview = await previewChatbotSnapshot(pool, targetActor, previewInput);
  if (!preview.ok || preview.status !== "secrets_required")
    throw new Error("Round-trip preview not ready for secret resolution");
  const targetValues = new Map<string, string>();
  for (const slot of source.dependencies.secrets) {
    const label = slot.label.slice(slot.label.indexOf(" : ") + 3);
    const value =
      label === "Destination HTTP"
        ? "https://target.example.invalid/hook"
        : label === "URL OAuth2"
          ? "https://target.example.invalid/token"
          : label === "Corps HTTP"
            ? '{"roundTrip":true}'
            : `target-test-${slot.ref}`;
    targetValues.set(slot.ref, value);
  }
  const input = parseCommitImportInput({
    ...previewInput,
    planHash: preview.planHash,
    confirmation: issuePreviewReceipt(sessionSecret(), {
      actor: targetActor,
      sessionId: targetSession.id,
      planHash: preview.planHash,
    }),
    idempotencyKey: randomUUID(),
    secretValues: [...targetValues].map(([ref, value]) => ({ ref, value })),
  });
  // Force a real PostgreSQL failure at the final audit insert, after the
  // idempotent result and all business writes. Do not alter production code.
  const snapshot = async () => {
    const { rows } = await pool.query(
      `SELECT
       (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) AS links,
       (SELECT count(*)::int FROM chat_link_channels c JOIN chat_links l ON l.id=c.link_id WHERE l.organization_id=$1) AS channels,
       (SELECT count(*)::int FROM chatbot_configs WHERE organization_id=$1) AS configs,
       (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) AS models,
       (SELECT count(*)::int FROM fiche_collecte_versions v JOIN fiche_collectes m ON m.id=v.fiche_collecte_id WHERE m.organization_id=$1) AS versions,
       (SELECT count(*)::int FROM webhook_endpoints WHERE organization_id=$1) AS hooks,
       (SELECT count(*)::int FROM chatbot_bundle_import_results WHERE organization_id=$1) AS results,
       (SELECT count(*)::int FROM chatbot_bundle_audit WHERE organization_id=$1) AS audits,
       (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.namespace,r.scope_id),'[]'::jsonb) FROM runtime_cache_revisions r WHERE organization_id=$1) AS revisions`,
      [targetOrg],
    );
    return rows[0];
  };
  const before = await snapshot();
  await pool.query(`CREATE FUNCTION test_bundle_roundtrip_fail_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'test_bundle_roundtrip_fail_audit';
    END; $$`);
  try {
    await pool.query(`CREATE TRIGGER test_bundle_roundtrip_fail_audit
      BEFORE INSERT ON chatbot_bundle_audit FOR EACH ROW
      WHEN (NEW.operation = 'import' AND NEW.outcome = 'committed')
      EXECUTE FUNCTION test_bundle_roundtrip_fail_audit()`);
    await expect(
      commitBundleImport(pool, targetActor, targetSession, input, randomUUID()),
    ).rejects.toThrow("test_bundle_roundtrip_fail_audit");
    expect(await snapshot()).toEqual(before);
  } finally {
    await pool.query(
      "DROP TRIGGER IF EXISTS test_bundle_roundtrip_fail_audit ON chatbot_bundle_audit",
    );
    await pool.query("DROP FUNCTION IF EXISTS test_bundle_roundtrip_fail_audit()");
  }
  const result = await commitBundleImport(pool, targetActor, targetSession, input, randomUUID());
  expect(result.linkId).not.toBe(sourceLinkId);
  expect(result.counts.webhooksCreated).toBe(7);
  expect(result.replayed).toBe(false);
  const second = await exportChatbotSnapshot(pool, targetActor, result.linkId, options, noStorage);
  expect(readRoundTripDocument(second.text).chatbot.activationRequested).toBe(false);
  expect(second.text).not.toContain(result.linkId);
  expect(second.text).not.toContain(sourceLinkId);
  for (const secret of [...sourceSecrets, ...targetValues.values()])
    expect(second.text).not.toContain(secret);
  expect(second.text).not.toContain("roundTrip");
  // This comparison keeps the entire manifest, including exportReport,
  // definitions, scopes, snapshots, mappings, triggers and network settings.
  expect(normalizedRoundTrip(second.text)).toBe(normalizedRoundTrip(first.text));
  const targetHooks = await pgWebhookEndpointRepository(pool).list(targetOrg, {
    chatLinkId: result.linkId,
  });
  expect(targetHooks).toHaveLength(7);
  expect(targetHooks.every((hook) => !hook.enabled)).toBe(true);
  expect(targetHooks.every((hook) => hook.url === "https://target.example.invalid/hook")).toBe(
    true,
  );
  expect(targetHooks.every((hook) => hook.bodyTemplate === '{"roundTrip":true}')).toBe(true);
  for (const hook of source.webhooks) {
    const native = targetHooks.find((candidate) => candidate.auth.type === hook.auth.type);
    if (!native) throw new Error("Missing target authentication");
    const expected: Record<string, unknown> = { type: hook.auth.type };
    for (const [key, value] of Object.entries(hook.auth)) {
      if (!key.endsWith("Ref")) {
        expected[key] = value;
        continue;
      }
      if (typeof value !== "string" || !targetValues.has(value))
        throw new Error("Missing target authentication slot");
      expected[key.slice(0, -3)] = targetValues.get(value);
    }
    expect(native.auth).toMatchObject(expected);
  }
  const replay = await commitBundleImport(pool, targetActor, targetSession, input, randomUUID());
  expect(replay).toEqual({ ...result, replayed: true });
  expect(
    (
      await pgWebhookEndpointRepository(pool).list(targetOrg, {
        chatLinkId: result.linkId,
      })
    ).length,
  ).toBe(7);
  const sourceAgain = await exportChatbotSnapshot(pool, actor, sourceLinkId, options, noStorage);
  expect(normalizedRoundTrip(sourceAgain.text)).toBe(normalizedRoundTrip(first.text));
}

beforeAll(async () => {
  process.env.SESSION_SECRET = "c".repeat(64);
  process.env.LINK_TOKEN_KEY = "d".repeat(64);
  process.env.WEBHOOK_SECRET_KEY = "e".repeat(64);
  pool = await setupDb();
  org = await makeOrganization(pool, "Commit import");
  const userId = await makeUser(pool, "commit@example.test");
  await addMembership(pool, org, userId);
  actor = { id: userId, organizationId: org, role: "admin", isSuperAdmin: false };
  sessionTokenHash = "f".repeat(64);
  const session = await pool.query<{ id: string }>(
    "INSERT INTO sessions (token_hash, user_id, active_organization_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour') RETURNING id",
    [sessionTokenHash, userId, org],
  );
  sessionId = session.rows[0]?.id ?? "";
});
afterAll(async () => {
  if (pool) await pool.end();
});

describe("B04.C commit and idempotency PostgreSQL", () => {
  it("UI05-A1 refuses registered exports and a signed V1 commit without any new resources", async () => {
    const sourceOrg = await makeOrganization(pool, "Registered V1 guard");
    const id = await makeUser(pool, "registered-v1-guard@example.test");
    await addMembership(pool, sourceOrg, id);
    const who: Actor = { id, organizationId: sourceOrg, role: "admin", isSuperAdmin: false };
    const tokenHash = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
    const row = await pool.query<{ id: string }>(
      "INSERT INTO sessions (token_hash, user_id, active_organization_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour') RETURNING id",
      [tokenHash, id, sourceOrg],
    );
    const session = {
      id: row.rows[0]?.id ?? "",
      tokenHash,
      userId: id,
      activeOrganizationId: sourceOrg,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const original = manifest();
    const ordinary = await previewChatbotSnapshot(pool, who, previewRequest(original));
    if (!ordinary.ok || ordinary.status !== "ready") throw new Error("Ordinary preview invalid");
    const source = await commitBundleImport(
      pool,
      who,
      session,
      parseCommitImportInput({
        ...previewRequest(original),
        planHash: ordinary.planHash,
        confirmation: issuePreviewReceipt(sessionSecret(), {
          actor: who,
          sessionId: session.id,
          planHash: ordinary.planHash,
        }),
        idempotencyKey: randomUUID(),
        secretValues: [],
      }),
      randomUUID(),
    );
    const model = await pool.query<{ id: string }>(
      "SELECT id FROM fiche_collectes WHERE organization_id=$1 AND key='commit-model'",
      [sourceOrg],
    );
    expect(model.rowCount).toBe(1);
    const profileId = model.rows[0]?.id;
    if (!profileId) throw new Error("Missing profile model");
    await pool.query(
      "UPDATE chat_links SET identification_mode='registered', registration_requires_approval=true, registration_two_factor_required=true, profile_model_id=$2 WHERE id=$1",
      [source.linkId, profileId],
    );
    await pool.query(
      "UPDATE chat_link_channels SET identification_mode='registered' WHERE link_id=$1 AND channel='page'",
      [source.linkId],
    );
    for (const transport of ["json", "archive"] as const) {
      await expect(
        exportChatbotSnapshot(
          pool,
          who,
          source.linkId,
          {
            acknowledgeSensitiveContent: true,
            includeWebhooks: false,
            transport,
          },
          () => {
            throw new Error("Unexpected storage");
          },
        ),
      ).rejects.toMatchObject({ status: 400, code: "registered_bundle_v1_unsupported" });
    }
    const readCounts = async () =>
      (
        await pool.query(
          `SELECT
        (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) AS links,
        (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) AS models,
        (SELECT count(*)::int FROM chatbot_bundle_import_results WHERE organization_id=$1) AS results`,
          [sourceOrg],
        )
      ).rows[0];
    const counts = await readCounts();
    const legacy = manifest();
    legacy.chatbot.channels.page.identificationMode = "registered";
    const legacyModel = legacy.dependencies.models[0];
    if (!legacyModel) throw new Error("Invalid fixture");
    legacyModel.ref = "must-not-create";
    legacyModel.definition = { ...definition, key: "must-not-create" };
    const request = previewRequest(legacy);
    expect(parseBundle(request.bundle).ok).toBe(true);
    expect(await previewChatbotSnapshot(pool, who, request)).toEqual({
      ok: false,
      readyToImport: false,
      status: "invalid",
      issues: [
        {
          code: "registered_bundle_v1_unsupported",
          path: "/chatbot/channels/page/identificationMode",
        },
      ],
    });
    // Valid server signature, not a client-invented proof. The commit must
    // recompose the V1 document rather than trust any earlier receipt.
    const planHash = "a".repeat(64);
    const input = parseCommitImportInput({
      ...request,
      planHash,
      confirmation: issuePreviewReceipt(sessionSecret(), {
        actor: who,
        sessionId: session.id,
        planHash,
      }),
      idempotencyKey: randomUUID(),
      secretValues: [],
    });
    await expect(commitBundleImport(pool, who, session, input, randomUUID())).rejects.toMatchObject(
      {
        status: 409,
      },
    );
    expect(await readCounts()).toEqual(counts);
    const security = await pool.query(
      "SELECT identification_mode, registration_requires_approval, registration_two_factor_required, profile_model_id, actif FROM chat_links WHERE id=$1",
      [source.linkId],
    );
    expect(security.rows[0]).toEqual({
      identification_mode: "registered",
      registration_requires_approval: true,
      registration_two_factor_required: true,
      profile_model_id: profileId,
      actif: false,
    });
  });
  it("commits once, then replays the exact result without new business writes", async () => {
    const key = randomUUID();
    const input = await makeCommitRequest(key);
    const session = {
      id: sessionId,
      tokenHash: sessionTokenHash,
      userId: actor.id,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const first = await commitBundleImport(pool, actor, session, input, randomUUID());
    expect(first.replayed).toBe(false);
    expect(first.counts.versionsCreated).toBe(1);
    expect(first.linkId).toMatch(/^[a-f0-9-]{36}$/);
    const link = await pool.query("SELECT actif FROM chat_links WHERE id=$1", [first.linkId]);
    expect(link.rows[0]).toEqual({ actif: false });
    const second = await commitBundleImport(pool, actor, session, input, randomUUID());
    expect(second).toMatchObject({ ...first, replayed: true });
    const count = await pool.query(
      "SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1",
      [org],
    );
    expect(count.rows[0].n).toBe(1);
    const result = await pool.query(
      "SELECT outcome FROM chatbot_bundle_audit WHERE organization_id=$1 AND operation='import' ORDER BY id",
      [org],
    );
    expect(result.rows.map((row) => row.outcome)).toEqual(["committed", "replayed"]);
  });
  it("rejects same key with different content and does not create a second link", async () => {
    const key = randomUUID();
    const document = manifest();
    const model = document.dependencies.models[0];
    if (!model) throw new Error("Fixture invalide");
    model.ref = "commit-model-b";
    model.definition.key = "commit-model-b";
    const input = await makeCommitRequest(key, document);
    const session = {
      id: sessionId,
      tokenHash: sessionTokenHash,
      userId: actor.id,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const first = await commitBundleImport(pool, actor, session, input, randomUUID());
    const changed = {
      ...input,
      preview: {
        ...input.preview,
        bundle: JSON.stringify({ ...document, metadata: { name: "Other" } }),
      },
    };
    await expect(commitBundleImport(pool, actor, session, changed, randomUUID())).rejects.toThrow();
    const count = await pool.query(
      "SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1",
      [org],
    );
    expect(count.rows[0].n).toBe(2);
    expect(
      (await pool.query("SELECT id FROM chat_links WHERE id=$1", [first.linkId])).rowCount,
    ).toBe(1);
  });
  it("denies a replay after membership revocation", async () => {
    const document = manifest();
    const model = document.dependencies.models[0];
    if (!model) throw new Error("Fixture invalide");
    model.ref = "commit-model-revoked";
    model.definition.key = "commit-model-revoked";
    const input = await makeCommitRequest(randomUUID(), document);
    const session = {
      id: sessionId,
      tokenHash: sessionTokenHash,
      userId: actor.id,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const first = await commitBundleImport(pool, actor, session, input, randomUUID());
    await pool.query("DELETE FROM organization_members WHERE organization_id=$1 AND user_id=$2", [
      org,
      actor.id,
    ]);
    await expect(commitBundleImport(pool, actor, session, input, randomUUID())).rejects.toThrow();
    expect(
      (await pool.query("SELECT id FROM chat_links WHERE id=$1", [first.linkId])).rowCount,
    ).toBe(1);
  });
  it("materializes a disabled webhook against the persisted collection snapshot", async () => {
    const document = manifest();
    const model = document.dependencies.models[0];
    if (!model) throw new Error("Fixture invalide");
    model.ref = "hook-model";
    model.definition.key = "hook-model";
    document.chatbot.config.mission = "hybrid";
    document.chatbot.config.fiches = [
      {
        key: "hook-collection",
        label: "Hook collection",
        description: "",
        intent: "",
        fields: model.definition.fields,
        statuses: [],
        renderTemplate: "# Test",
        instructions: "",
        sourceModelRef: "hook-model",
      },
    ] as never;
    (document.dependencies as { secrets: unknown[] }).secrets = [
      { ref: "hook-url", label: "Hook URL" },
    ];
    (document as { webhooks?: unknown[] }).webhooks = [
      {
        ref: "hook",
        ficheKey: "hook-collection",
        name: "Test hook",
        description: "",
        enabledRequested: true,
        httpMethod: "POST",
        urlRef: "hook-url",
        headers: [],
        queryParams: [],
        bodyMode: "json",
        bodyTemplate: "{}",
        fieldMappings: [],
        triggers: [{ eventType: "fiche.validated", fieldKey: null, fieldKeys: null }],
        auth: { type: "none" },
        timeoutMs: 10_000,
        maxAttempts: 3,
        retryBackoffMs: 30_000,
        followRedirects: false,
        tlsVerify: true,
        allowInsecureHttp: false,
        allowPrivateNetwork: false,
      },
    ];
    await addMembership(pool, org, actor.id);
    const preview = await previewChatbotSnapshot(
      pool,
      actor,
      previewRequest(document, { reviewWebhookRefs: ["hook"] }),
    );
    if (!preview.ok || preview.status !== "secrets_required")
      throw new Error(JSON.stringify(preview));
    const confirmation = issuePreviewReceipt(sessionSecret(), {
      actor,
      sessionId,
      planHash: preview.planHash,
    });
    const input = parseCommitImportInput({
      ...previewRequest(document, { reviewWebhookRefs: ["hook"] }),
      planHash: preview.planHash,
      confirmation,
      idempotencyKey: randomUUID(),
      secretValues: [{ ref: "hook-url", value: "https://example.invalid/hook" }],
    });
    const session = {
      id: sessionId,
      tokenHash: sessionTokenHash,
      userId: actor.id,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const result = await commitBundleImport(pool, actor, session, input, randomUUID());
    const row = await pool.query(
      "SELECT enabled, url FROM webhook_endpoints WHERE organization_id=$1 AND chat_link_id=$2",
      [org, result.linkId],
    );
    expect(row.rows).toEqual([{ enabled: false, url: "https://example.invalid/hook" }]);
  });
  it("serializes concurrent commits with the same idempotency key", async () => {
    const document = manifest();
    const model = document.dependencies.models[0];
    if (!model) throw new Error("Fixture invalide");
    model.ref = "commit-model-concurrent";
    model.definition.key = "commit-model-concurrent";
    const input = await makeCommitRequest(randomUUID(), document);
    const session = {
      id: sessionId,
      tokenHash: sessionTokenHash,
      userId: actor.id,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const outcomes = await Promise.allSettled([
      commitBundleImport(pool, actor, session, input, randomUUID()),
      commitBundleImport(pool, actor, session, input, randomUUID()),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const resultRows = await pool.query(
      "SELECT count(*)::int AS n FROM chatbot_bundle_import_results WHERE organization_id=$1 AND idempotency_key=$2",
      [org, input.idempotencyKey],
    );
    expect(resultRows.rows[0].n).toBe(1);
  });
  it("resolves and persists all seven native webhook authentication modes", async () => {
    const document = manifest();
    const model = document.dependencies.models[0];
    if (!model) throw new Error("Fixture invalide");
    model.ref = "multi-hook-model";
    model.definition.key = "multi-hook-model";
    const collectionKey = "multi-hook-collection";
    document.chatbot.config.mission = "hybrid";
    document.chatbot.config.fiches = [
      {
        key: collectionKey,
        label: "Multi hook collection",
        description: "",
        intent: "",
        fields: model.definition.fields,
        statuses: [],
        renderTemplate: "# Test",
        instructions: "",
        sourceModelRef: "multi-hook-model",
      },
    ] as never;
    const secretRefs = [
      "hook-url",
      "bearer-token",
      "basic-user",
      "basic-password",
      "header-key",
      "query-key",
      "hmac-secret",
      "oauth-url",
      "oauth-client",
      "oauth-secret",
    ] as const;
    (document.dependencies as { secrets: unknown[] }).secrets = secretRefs.map((ref) => ({
      ref,
      label: ref,
    }));
    const base = {
      ficheKey: collectionKey,
      name: "Multi auth hook",
      description: "",
      enabledRequested: true,
      httpMethod: "POST",
      urlRef: "hook-url",
      headers: [],
      queryParams: [],
      bodyMode: "json",
      bodyTemplate: '{"roundTrip":true}',
      fieldMappings: [],
      triggers: [{ eventType: "fiche.validated", fieldKey: null, fieldKeys: null }],
      timeoutMs: 10_000,
      maxAttempts: 3,
      retryBackoffMs: 30_000,
      followRedirects: false,
      tlsVerify: true,
      allowInsecureHttp: false,
      allowPrivateNetwork: false,
    };
    const auths = [
      { type: "none" },
      { type: "bearer", tokenRef: "bearer-token" },
      { type: "basic", usernameRef: "basic-user", passwordRef: "basic-password" },
      { type: "api_key_header", headerName: "X-Test-Key", keyRef: "header-key" },
      { type: "api_key_query", paramName: "api_key", keyRef: "query-key" },
      { type: "hmac", secretRef: "hmac-secret" },
      {
        type: "oauth2_client_credentials",
        tokenUrlRef: "oauth-url",
        clientIdRef: "oauth-client",
        clientSecretRef: "oauth-secret",
        scope: "",
      },
    ];
    (document as { webhooks?: unknown[] }).webhooks = auths.map((auth, index) => ({
      ...base,
      ref: `hook-${index}`,
      auth,
    }));
    const webhookOptions = {
      reviewWebhookRefs: auths.map((_, index) => `hook-${index}`),
    };
    const preview = await previewChatbotSnapshot(
      pool,
      actor,
      previewRequest(document, webhookOptions),
    );
    if (!preview.ok || preview.status !== "secrets_required")
      throw new Error(JSON.stringify(preview));
    const confirmation = issuePreviewReceipt(sessionSecret(), {
      actor,
      sessionId,
      planHash: preview.planHash,
    });
    const slotValues: Record<string, string> = {
      "hook-url": "https://example.invalid/hook",
      "bearer-token": "bearer-test-value",
      "basic-user": "basic-test-user",
      "basic-password": "basic-test-password",
      "header-key": "header-test-key",
      "query-key": "query-test-key",
      "hmac-secret": "hmac-test-secret",
      "oauth-url": "https://example.invalid/token",
      "oauth-client": "oauth-test-client",
      "oauth-secret": "oauth-test-secret",
    };
    const input = parseCommitImportInput({
      ...previewRequest(document, webhookOptions),
      planHash: preview.planHash,
      confirmation,
      idempotencyKey: randomUUID(),
      secretValues: secretRefs.map((ref) => ({ ref, value: slotValues[ref] })),
    });
    const session = {
      id: sessionId,
      tokenHash: sessionTokenHash,
      userId: actor.id,
      activeOrganizationId: org,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    const result = await commitBundleImport(pool, actor, session, input, randomUUID());
    expect(result.counts.webhooksCreated).toBe(7);
    const rows = await pool.query(
      "SELECT enabled, auth_type, auth_config_enc, url FROM webhook_endpoints WHERE organization_id=$1 AND chat_link_id=$2 ORDER BY auth_type",
      [org, result.linkId],
    );
    expect(rows.rows).toHaveLength(7);
    expect(rows.rows.every((row) => row.enabled === false)).toBe(true);
    expect(
      rows.rows
        .filter((row) => row.auth_type !== "none")
        .every((row) => row.auth_config_enc !== null),
    ).toBe(true);
    expect(rows.rows.every((row) => row.url === "https://example.invalid/hook")).toBe(true);
    const serialized = JSON.stringify(result);
    for (const value of Object.values(slotValues)) expect(serialized).not.toContain(value);
    await qualifyWebhookRoundTrip(result.linkId, Object.values(slotValues));
  });
});
