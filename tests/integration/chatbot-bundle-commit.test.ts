import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import { parsePreviewInput } from "@/application/use-cases/chatbot-bundle/preview-import";
import { commitBundleImport } from "@/infrastructure/chatbot-bundle/import-commit-transaction";
import { issuePreviewReceipt } from "@/infrastructure/chatbot-bundle/preview-receipt";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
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
function previewRequest(document = manifest()) {
  return parsePreviewInput({
    bundle: JSON.stringify(document),
    bindingOptions: {},
    dataOptions: {},
    webhookOptions: {},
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
});
