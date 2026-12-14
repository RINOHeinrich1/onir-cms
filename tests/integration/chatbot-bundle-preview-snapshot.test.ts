import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { parsePreviewInput } from "@/application/use-cases/chatbot-bundle/preview-import";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import { recordBundlePreviewAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let actorA: Actor;
let actorB: Actor;
let orgB: string;
let orgSuspended: string;
let suspendedActor: Actor;
const bundle = JSON.stringify({
  format: "onir.chatbot-bundle",
  formatVersion: 1,
  metadata: { name: "Preview test" },
  chatbot: {
    label: "Preview test",
    type: "standard",
    expiresAt: null,
    activationRequested: false,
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
    models: [],
    modelVersions: [],
    privacyPolicies: [],
    assets: [],
    recordReferences: [],
    secrets: [],
  },
  records: [],
  bindings: [],
  webhooks: [],
});
const input = () =>
  parsePreviewInput({
    bundle,
    bindingOptions: {},
    dataOptions: {},
    webhookOptions: { omitWebhookRefs: [] },
  });

beforeAll(async () => {
  pool = await setupDb();
  const orgA = await makeOrganization(pool, "Preview A");
  orgB = await makeOrganization(pool, "Preview B");
  orgSuspended = await makeOrganization(pool, "Preview suspended");
  await pool.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [orgSuspended]);
  const userA = await makeUser(pool, "preview-a@example.test");
  const userB = await makeUser(pool, "preview-b@example.test");
  const userS = await makeUser(pool, "preview-s@example.test");
  actorA = { id: userA, organizationId: orgA, role: "admin", isSuperAdmin: false };
  actorB = { id: userB, organizationId: orgB, role: "admin", isSuperAdmin: false };
  suspendedActor = { id: userS, organizationId: orgSuspended, role: "admin", isSuperAdmin: false };
});

afterAll(async () => {
  if (pool) await pool.end();
});

describe("B03.D preview snapshot PostgreSQL", () => {
  it("computes a ready plan for an isolated tenant using a real read-only snapshot", async () => {
    const result = await previewChatbotSnapshot(pool, actorA, input());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe("ready");
    expect(result.readyToImport).toBe(true);
    expect(result.planHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.selections).toEqual([]);
    expect(result.counts).toEqual({ recordsToCreate: 0, recordsToReuse: 0, plannedAssetBytes: 0 });
  });

  it("isolates tenants and refuses a suspended organization", async () => {
    const other = await previewChatbotSnapshot(pool, actorB, input());
    expect(other.ok).toBe(true);
    if (other.ok) expect(other.status).toBe("ready");
    const suspended = await previewChatbotSnapshot(pool, suspendedActor, input());
    expect(suspended.ok).toBe(true);
    if (suspended.ok) {
      expect(suspended.status).toBe("blocked");
      expect(
        suspended.decisions.some(
          (decision) => decision.code === "organization_capacity_unavailable",
        ),
      ).toBe(true);
    }
  });

  it("persists only content-free preview audit metadata", async () => {
    const correlationId = "e3f74089-9f23-4faa-8590-49f6c968b100";
    await recordBundlePreviewAudit(pool, {
      organizationId: actorA.organizationId ?? "",
      actorId: actorA.id,
      correlationId,
      outcome: "prepared",
      status: 200,
      includeRecords: false,
      recordCount: 0,
    });
    const { rows } = await pool.query(
      "SELECT * FROM chatbot_bundle_audit WHERE correlation_id = $1",
      [correlationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      operation: "preview",
      outcome: "prepared",
      http_status: 200,
      record_count: 0,
    });
  });
});
