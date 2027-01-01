import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AiQuotaExceededError, ConflictError } from "@/application/errors";
import {
  type ExecuteProjectAiAttemptInput,
  executeProjectAiAttempt,
  type ProjectAiExecutionResult,
  reconcileProjectAiAttempt,
} from "@/application/use-cases/ai/execute-project-ai-attempt";
import type { AiUsage } from "@/domain/entities/ai-usage";
import {
  executeProjectAiAttemptWithPool,
  pgProjectAiExecutionDependencies,
  reconcileProjectAiAttemptWithPool,
} from "@/infrastructure/ai/project-ai-execution";
import { pgAiUsageRepository } from "@/infrastructure/db/ai-usage-repository";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { pgProjectAiAccountingRepository } from "@/infrastructure/db/project-ai-accounting-repository";
import { sealAiKey } from "@/lib/ai-crypto";
import { makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

const SECRET_API_KEY = "sk-d1-secret-provider-key-never-log";
const SECRET_SYSTEM = "SECRET_SYSTEM_PROMPT_DO_NOT_PERSIST";
const SECRET_USER_CONTENT = "PRIVATE_USER_CONTENT_DO_NOT_PERSIST";

let owner: Pool;
let server: Server;
let endpoint = "";
let handler: (
  body: Record<string, unknown>,
  res: ServerResponse,
  index: number,
) => void | Promise<void> = (_body, res) => {
  res.writeHead(500);
  res.end("no handler");
};
let requests: { body: Record<string, unknown> }[] = [];
const previousEnv = new Map<string, string | undefined>();
const envKeys = ["AI_PROVIDER_KEY", "AI_REQUEST_TIMEOUT_MS"] as const;

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05_D1_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05_d1_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw new Error("Base locale jetable onir_ui05_d1_test et ONIR_UI05_D1_ALLOW_RESET=1 requis");
  for (const key of envKeys) previousEnv.set(key, process.env[key]);
  process.env.AI_PROVIDER_KEY = "a".repeat(64);
  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push({ body });
      await handler(body, res, requests.length);
    } catch {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end('{"error":"test server"}');
      }
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  owner = await setupDb();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await owner?.end();
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  requests = [];
  delete process.env.AI_REQUEST_TIMEOUT_MS;
  handler = (_body, res) => {
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"handler not configured"}');
  };
});

function json(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function measured(content: string, prompt: number, completion: number, total: number) {
  return {
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: total,
      completion_tokens_details: { reasoning_tokens: 3 },
    },
  };
}

type Fixture = {
  org: string;
  actorId: string;
  providerId: string;
  model: string;
  clusterId: string | null;
  target: {
    organizationId: string;
    aiProviderId: string;
    aiModel: string;
    aiClusterId?: string | null;
  };
};

async function makeFixture(options: { cluster?: boolean } = {}): Promise<Fixture> {
  const org = await makeOrganization(owner, `D1 org ${randomUUID()}`);
  const actorId = await makeUser(owner, `${randomUUID()}@d1.test`);
  const sealed = sealAiKey(SECRET_API_KEY);
  const provider = (
    await owner.query<{ id: string }>(
      `INSERT INTO ai_providers
         (organization_id, label, preset, dialect, base_url,
          api_key_ciphertext, api_key_iv, api_key_tag, api_key_hint)
       VALUES ($1, 'D1 Provider', 'custom', 'openai', $2, $3, $4, $5, 'hint')
       RETURNING id`,
      [org, endpoint, sealed.ciphertext, sealed.iv, sealed.tag],
    )
  ).rows[0]!;
  const model = "d1-model";
  await owner.query(
    `INSERT INTO ai_provider_models (organization_id, provider_id, model_id, label, source)
     VALUES ($1, $2, $3, 'D1 Model', 'manual')`,
    [org, provider.id, model],
  );
  let clusterId: string | null = null;
  if (options.cluster === true) {
    clusterId = (
      await owner.query<{ id: string }>(
        "INSERT INTO ai_clusters (organization_id, label) VALUES ($1, 'D1 Cluster') RETURNING id",
        [org],
      )
    ).rows[0]!.id;
    await owner.query(
      `INSERT INTO ai_cluster_members (cluster_id, organization_id, position, provider_id, model)
       VALUES ($1, $2, 1, $3, $4)`,
      [clusterId, org, provider.id, model],
    );
    await pgAiUsageRepository(owner).setDefault(
      org,
      "assistant",
      { kind: "cluster", clusterId },
      null,
    );
  }
  return {
    org,
    actorId,
    providerId: provider.id,
    model,
    clusterId,
    target: {
      organizationId: org,
      aiProviderId: provider.id,
      aiModel: model,
      aiClusterId: clusterId,
    },
  };
}

async function configureQuota(fixture: Fixture, maxTokens = 1_000) {
  const quotas = pgOrganizationAiQuotaRepository(owner);
  const allocations: {
    target:
      | { kind: "model"; providerId: string; model: string }
      | { kind: "cluster"; clusterId: string };
    maxTokens: number | null;
  }[] = [
    {
      target: { kind: "model", providerId: fixture.providerId, model: fixture.model },
      maxTokens,
    },
  ];
  if (fixture.clusterId !== null)
    allocations.push({
      target: { kind: "cluster", clusterId: fixture.clusterId },
      maxTokens,
    });
  await quotas.saveLimits(fixture.org, {
    maxChatbots: null,
    maxTokens,
    maxMessages: null,
    messageLimitPolicy: "block",
    tokenResetMode: "manual",
    tokenResetDays: null,
    allocations,
  });
}

function baseInput(
  fixture: Fixture,
  sessionId: string,
  attemptKey: string,
  overrides: Partial<ExecuteProjectAiAttemptInput> = {},
): ExecuteProjectAiAttemptInput {
  return {
    actor: { id: fixture.actorId, organizationId: fixture.org },
    sessionId,
    phase: "project_creation.brief",
    attemptKey,
    routingUsage: "assistant" as AiUsage,
    target: null,
    system: SECRET_SYSTEM,
    messages: [{ role: "user", content: SECRET_USER_CONTENT }],
    ...overrides,
  };
}

async function attemptRow(attemptId: string) {
  return (
    await owner.query<Record<string, unknown>>(
      `SELECT attempt_id, attempt_number, organization_id, actor_id, session_id, phase,
              provider_id, provider_label, model, cluster_id, prompt_tokens::int,
              completion_tokens::int, total_tokens::int, usage_quality, accounting_state,
              accounting_reason, finalized_at, reconciled_at
         FROM ai_usage_events WHERE attempt_id=$1`,
      [attemptId],
    )
  ).rows[0]!;
}

async function usageTotals(org: string, fixture: Fixture) {
  const events = (
    await owner.query<{ n: number; total: string }>(
      "SELECT count(*)::int AS n, COALESCE(sum(total_tokens),0)::text AS total FROM ai_usage_events WHERE organization_id=$1",
      [org],
    )
  ).rows[0]!;
  const budget = (
    await owner.query<{ tokens_used: string }>(
      "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
      [org],
    )
  ).rows[0];
  const modelAllocation = (
    await owner.query<{ tokens_used: string }>(
      `SELECT tokens_used::text FROM organization_ai_allocations
        WHERE organization_id=$1 AND target_kind='model' AND provider_id=$2 AND model=$3`,
      [org, fixture.providerId, fixture.model],
    )
  ).rows[0];
  const clusterAllocation =
    fixture.clusterId === null
      ? null
      : ((
          await owner.query<{ tokens_used: string }>(
            `SELECT tokens_used::text FROM organization_ai_allocations
              WHERE organization_id=$1 AND target_kind='cluster' AND cluster_id=$2`,
            [org, fixture.clusterId],
          )
        ).rows[0]?.tokens_used ?? null);
  return {
    events: events.n,
    journalTotal: Number(events.total),
    budget: Number(budget?.tokens_used ?? "0"),
    modelAllocation: Number(modelAllocation?.tokens_used ?? "0"),
    clusterAllocation: clusterAllocation === null ? null : Number(clusterAllocation),
  };
}

async function budgetState(org: string, fixture: Fixture) {
  const budget = (
    await owner.query<{ tokens_used: string; period: Date }>(
      "SELECT tokens_used::text, token_period_started_at AS period FROM organization_ai_budgets WHERE organization_id=$1",
      [org],
    )
  ).rows[0]!;
  const model = (
    await owner.query<{ tokens_used: string }>(
      `SELECT tokens_used::text FROM organization_ai_allocations
        WHERE organization_id=$1 AND target_kind='model' AND provider_id=$2 AND model=$3`,
      [org, fixture.providerId, fixture.model],
    )
  ).rows[0];
  const cluster = fixture.clusterId
    ? (
        await owner.query<{ tokens_used: string }>(
          `SELECT tokens_used::text FROM organization_ai_allocations
            WHERE organization_id=$1 AND target_kind='cluster' AND cluster_id=$2`,
          [org, fixture.clusterId],
        )
      ).rows[0]
    : undefined;
  return {
    budget: Number(budget.tokens_used),
    model: Number(model?.tokens_used ?? "0"),
    cluster: cluster === undefined ? null : Number(cluster.tokens_used),
    period: budget.period.toISOString(),
  };
}

function lossyFinalizePool(pool: Pool): Pool {
  return new Proxy(pool, {
    get(target, property) {
      if (property === "connect") {
        return async () => {
          const client = await target.connect();
          let updateSeen = false;
          return new Proxy(client, {
            get(clientTarget, key) {
              if (key === "query") {
                return async (...args: unknown[]) => {
                  const text = args[0];
                  const result = await (
                    clientTarget.query as (...a: unknown[]) => Promise<unknown>
                  )(...args);
                  if (typeof text === "string" && /UPDATE\s+ai_usage_events/i.test(text))
                    updateSeen = true;
                  if (updateSeen && typeof text === "string" && /^\s*COMMIT\b/i.test(text))
                    throw new Error("COMMIT response lost");
                  return result;
                };
              }
              const value = Reflect.get(clientTarget, key, clientTarget);
              return typeof value === "function" ? value.bind(clientTarget) : value;
            },
          }) as typeof client;
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as Pool;
}

describe("UI05-D1 — exécution IA comptabilisée pour la composition de projets", () => {
  it("mesure l'usage réel, résout le cluster natif et tient journal/budget/allocations exacts sans télémétrie sensible", async () => {
    const fixture = await makeFixture({ cluster: true });
    await configureQuota(fixture);
    handler = (_body, res) => json(res, 200, measured("réponse OK", 10, 5, 15));
    const sessionId = randomUUID();
    const attemptId = randomUUID();
    const result = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, attemptId, { target: null }),
    );
    expect(result.status).toBe("completed");
    if (result.status !== "completed") throw new Error("completed attendu");
    expect(result.content).toBe("réponse OK");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body.model).toBe("d1-model");
    const row = await attemptRow(attemptId);
    expect(row).toMatchObject({
      attempt_id: attemptId,
      attempt_number: 1,
      organization_id: fixture.org,
      actor_id: fixture.actorId,
      session_id: sessionId,
      phase: "project_creation.brief",
      provider_id: fixture.providerId,
      model: "d1-model",
      cluster_id: fixture.clusterId,
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      usage_quality: "measured",
      accounting_state: "recorded",
      accounting_reason: null,
    });
    const telemetry = JSON.stringify(row);
    expect(telemetry).not.toContain(SECRET_API_KEY);
    expect(telemetry).not.toContain(SECRET_SYSTEM);
    expect(telemetry).not.toContain(SECRET_USER_CONTENT);
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: 15,
    });
  });

  it("distingue l'usage estimé quand le fournisseur n'en fournit pas", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    handler = (_body, res) =>
      json(res, 200, {
        choices: [{ message: { content: "abcd" }, finish_reason: "stop" }],
      });
    const attemptId = randomUUID();
    const result = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, randomUUID(), attemptId, { target: fixture.target }),
    );
    expect(result.status).toBe("completed");
    if (result.status !== "completed") throw new Error("completed attendu");
    const row = await attemptRow(attemptId);
    expect(row.usage_quality).toBe("estimated");
    expect(row.accounting_state).toBe("recorded");
    const total = Number(row.total_tokens);
    expect(total).toBeGreaterThan(0);
    expect(Number(row.prompt_tokens)).toBeGreaterThan(0);
    expect(result.attempt.usage.quality).toBe("estimated");
    expect(result.attempt.usage.totalTokens).toBe(total);
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: total,
      budget: total,
      modelAllocation: total,
      clusterAllocation: null,
    });
  });

  it("persiste l'incertitude sur timeout avec zéro débit", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    process.env.AI_REQUEST_TIMEOUT_MS = "80";
    handler = (_body, res) => {
      setTimeout(() => json(res, 200, measured("trop tard", 10, 5, 15)), 250);
    };
    const attemptId = randomUUID();
    const result = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, randomUUID(), attemptId, { target: fixture.target }),
    );
    expect(result.status).toBe("failed");
    if (result.status !== "failed") throw new Error("failed attendu");
    expect(result.failure).toBe("timeout");
    expect(requests).toHaveLength(1);
    const row = await attemptRow(attemptId);
    expect(row).toMatchObject({
      usage_quality: "unknown",
      accounting_state: "uncertain",
      accounting_reason: "timeout",
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    });
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 0,
      budget: 0,
      modelAllocation: 0,
      clusterAllocation: null,
    });
  });

  it("persiste l'incertitude sur JSON HTTP invalide avec zéro débit", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    handler = (_body, res) => json(res, 200, '{"choices": [');
    const attemptId = randomUUID();
    const result = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, randomUUID(), attemptId, { target: fixture.target }),
    );
    expect(result.status).toBe("failed");
    if (result.status !== "failed") throw new Error("failed attendu");
    expect(result.failure).toBe("invalid_response");
    expect(requests).toHaveLength(1);
    const row = await attemptRow(attemptId);
    expect(row).toMatchObject({
      usage_quality: "unknown",
      accounting_state: "uncertain",
      accounting_reason: "invalid_json",
      total_tokens: 0,
    });
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 0,
      budget: 0,
      modelAllocation: 0,
      clusterAllocation: null,
    });
  });

  it("exploite singleAttempt, identifie chaque réémission et ne rappelle jamais la même tentative", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    let call = 0;
    handler = (_body, res) => {
      call += 1;
      if (call === 1) json(res, 503, { error: "temporarily unavailable" });
      else json(res, 200, measured("ok", 7, 3, 10));
    };
    const sessionId = randomUUID();
    const attemptA = randomUUID();
    const first = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, attemptA, { target: fixture.target, maxTokens: 50 }),
    );
    expect(first.status).toBe("failed");
    expect(requests).toHaveLength(1); // singleAttempt: pas de retry HTTP automatique
    const rowA = await attemptRow(attemptA);
    expect(rowA).toMatchObject({
      attempt_number: 1,
      usage_quality: "unknown",
      accounting_state: "uncertain",
    });
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({
      events: 1,
      journalTotal: 0,
      budget: 0,
    });

    // Même tentative réémise : aucun nouvel appel, aucun débit.
    const replayA = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, attemptA, { target: fixture.target }),
    );
    expect(replayA.status).toBe("uncertain");
    expect(requests).toHaveLength(1);
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({ events: 1, budget: 0 });

    // Réémission explicite avec nouvelle tentative identifiée : nouvel appel + débit distinct.
    const attemptB = randomUUID();
    const second = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, attemptB, { target: fixture.target, maxTokens: 50 }),
    );
    expect(second.status).toBe("completed");
    expect(requests).toHaveLength(2);
    const rowB = await attemptRow(attemptB);
    expect(rowB).toMatchObject({
      attempt_number: 2,
      usage_quality: "measured",
      accounting_state: "recorded",
      total_tokens: 10,
    });
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({
      events: 2,
      journalTotal: 10,
      budget: 10,
      modelAllocation: 10,
    });
    // Même tentative déjà comptabilisée : rejeu sans appel ni double débit.
    const replayB = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, attemptB, { target: fixture.target }),
    );
    expect(replayB.status).toBe("already_recorded");
    expect(requests).toHaveLength(2);
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({ events: 2, budget: 10 });
  });

  it("échoue atomiquement si le recorder/DB échoue puis réconcilie sans double débit", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    handler = (_body, res) => json(res, 200, measured("ok", 10, 5, 15));
    const sessionId = randomUUID();
    const attemptId = randomUUID();
    await owner.query(`CREATE OR REPLACE FUNCTION d1_fail_budget_update() RETURNS trigger AS $$
      BEGIN
        IF NEW.tokens_used <> OLD.tokens_used THEN
          RAISE EXCEPTION 'd1 recorder budget failure';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await owner.query(
      "CREATE TRIGGER d1_fail_budget_update BEFORE UPDATE ON organization_ai_budgets FOR EACH ROW EXECUTE FUNCTION d1_fail_budget_update()",
    );
    let result: ProjectAiExecutionResult | undefined;
    try {
      result = await executeProjectAiAttemptWithPool(
        owner,
        baseInput(fixture, sessionId, attemptId, { target: fixture.target }),
      );
    } finally {
      await owner.query("DROP TRIGGER IF EXISTS d1_fail_budget_update ON organization_ai_budgets");
      await owner.query("DROP FUNCTION IF EXISTS d1_fail_budget_update()");
    }
    expect(result?.status).toBe("uncertain");
    if (result?.status !== "uncertain") throw new Error("incertain attendu");
    expect(result.failure).toBe("accounting_failed");
    expect(requests).toHaveLength(1);
    expect(await attemptRow(attemptId)).toMatchObject({
      usage_quality: "unknown",
      accounting_state: "uncertain",
      total_tokens: 0,
    });
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 0,
      budget: 0,
      modelAllocation: 0,
      clusterAllocation: null,
    });

    const reconciled = await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId,
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, quality: "measured" },
    });
    expect(reconciled.accountingState).toBe("reconciled");
    expect(reconciled.usage).toEqual({
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
      quality: "measured",
    });
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: null,
    });
    // Deuxième réconciliation identique : idempotente, aucun nouveau débit.
    const again = await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId,
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, quality: "measured" },
    });
    expect(again.accountingState).toBe("reconciled");
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: null,
    });
  });

  it("gère la perte de réponse du COMMIT de finalisation sans double débit à la réconciliation", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    handler = (_body, res) => json(res, 200, measured("ok", 12, 3, 15));
    const sessionId = randomUUID();
    const attemptId = randomUUID();
    const result = await executeProjectAiAttempt(
      pgProjectAiExecutionDependencies(lossyFinalizePool(owner)),
      baseInput(fixture, sessionId, attemptId, { target: fixture.target }),
    );
    expect(result.status).toBe("uncertain");
    if (result.status !== "uncertain") throw new Error("incertain attendu");
    expect(result.failure).toBe("accounting_failed");
    expect(requests).toHaveLength(1);
    // Le COMMIT réel a eu lieu malgré la réponse perdue : une seule écriture.
    expect(await attemptRow(attemptId)).toMatchObject({
      usage_quality: "measured",
      accounting_state: "recorded",
      total_tokens: 15,
    });
    const before = await usageTotals(fixture.org, fixture);
    expect(before).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: null,
    });
    const reconciled = await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId,
      usage: { promptTokens: 12, completionTokens: 3, totalTokens: 15, quality: "measured" },
    });
    expect(reconciled.accountingState).toBe("recorded");
    expect(await usageTotals(fixture.org, fixture)).toEqual(before);
    expect(requests).toHaveLength(1);
  });

  it("persiste une tentative interrompue et une reprise sans appel IA ni débit", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    handler = (_body, res) => json(res, 200, measured("ok", 10, 5, 15));
    const sessionId = randomUUID();
    const attemptId = randomUUID();
    const accounting = pgProjectAiAccountingRepository(owner);
    const begun = await accounting.beginAttempt({
      organizationId: fixture.org,
      actorId: fixture.actorId,
      sessionId,
      phase: "project_creation.brief",
      attemptId,
      providerId: fixture.providerId,
      providerLabel: "D1 Provider",
      model: fixture.model,
      clusterId: null,
      maxAttemptsPerSession: 10,
      maxAttemptsPerPhase: 5,
      maxSessionTokens: null,
      maxPhaseTokens: null,
      maxOutputTokens: 1000,
      requestedMaxTokens: 100,
    });
    expect(begun.kind).toBe("created");
    expect(await attemptRow(attemptId)).toMatchObject({
      usage_quality: "unknown",
      accounting_state: "uncertain",
      total_tokens: 0,
    });
    // Reprise de la même tentative après interruption : aucun appel IA, aucun débit.
    const resumed = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, attemptId, { target: fixture.target }),
    );
    expect(resumed.status).toBe("uncertain");
    if (resumed.status !== "uncertain") throw new Error("uncertain attendu");
    expect(resumed.failure).toBe("existing_uncertain");
    expect(requests).toHaveLength(0);
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({
      events: 1,
      journalTotal: 0,
      budget: 0,
    });
    // Réconciliation sans nouvel appel IA : un seul débit.
    const reconciled = await reconcileProjectAiAttempt(
      { accounting },
      {
        organizationId: fixture.org,
        attemptId,
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, quality: "measured" },
      },
    );
    expect(reconciled.accountingState).toBe("reconciled");
    expect(requests).toHaveLength(0);
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: null,
    });
  });

  it("ADR-0203 — les cycles gardent les limites de tokens, les quotas et le rejeu exact", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture, 100);
    handler = (_body, res) => json(res, 200, measured("ok", 1, 1, 2));
    const sessionId = randomUUID();
    for (const phase of [
      "project_creation.brief",
      "project_creation.answer",
      "project_creation.spec",
    ]) {
      const input = baseInput(fixture, sessionId, randomUUID(), {
        target: fixture.target,
        attemptScope: "creation_run",
        phase,
        limits: { phases: { [phase]: { maxTotalTokens: 2 } } },
      });
      const first = await executeProjectAiAttemptWithPool(owner, input);
      expect(first.status).toBe("completed");
      expect(requests.at(-1)?.body.max_tokens).toBe(2);
      await expect(
        executeProjectAiAttemptWithPool(owner, { ...input, attemptKey: randomUUID() }),
      ).rejects.toThrow("Limite IA de phase atteinte (tokens)");
      const replay = await executeProjectAiAttemptWithPool(owner, input);
      expect(replay.status).toBe("already_recorded");
    }
    expect(requests).toHaveLength(3);
    await owner.query(
      "UPDATE organization_ai_budgets SET tokens_used=100 WHERE organization_id=$1",
      [fixture.org],
    );
    await expect(
      executeProjectAiAttemptWithPool(
        owner,
        baseInput(fixture, sessionId, randomUUID(), {
          target: fixture.target,
          phase: "project_creation.spec",
          attemptScope: "creation_run",
        }),
      ),
    ).rejects.toBeInstanceOf(AiQuotaExceededError);
    expect(requests).toHaveLength(3);
  });

  it("applique les plafonds configurables de session, phase et sortie sans nouvel appel", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture);
    handler = (_body, res) => json(res, 200, measured("ok", 1, 1, 2));
    const sessionId = randomUUID();
    const limits = {
      session: { maxAttempts: 2 },
      defaultPhase: { maxAttempts: 3, maxOutputTokens: 10 },
      phases: { "project_creation.brief": { maxAttempts: 1, maxOutputTokens: 5 } },
    };
    const first = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, randomUUID(), {
        target: fixture.target,
        maxTokens: 100,
        limits,
      }),
    );
    expect(first.status).toBe("completed");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body.max_tokens).toBe(5); // borne de sortie phase appliquée

    await expect(
      executeProjectAiAttemptWithPool(
        owner,
        baseInput(fixture, sessionId, randomUUID(), {
          target: fixture.target,
          limits,
        }),
      ),
    ).rejects.toBeInstanceOf(AiQuotaExceededError);
    expect(requests).toHaveLength(1);
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({ events: 1, budget: 2 });

    const otherPhase = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, randomUUID(), {
        target: fixture.target,
        phase: "project_creation.plan",
        limits,
      }),
    );
    expect(otherPhase.status).toBe("completed");
    expect(requests).toHaveLength(2);
    await expect(
      executeProjectAiAttemptWithPool(
        owner,
        baseInput(fixture, sessionId, randomUUID(), {
          target: fixture.target,
          phase: "project_creation.plan",
          limits,
        }),
      ),
    ).rejects.toBeInstanceOf(AiQuotaExceededError);
    expect(requests).toHaveLength(2);
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({ events: 2, budget: 4 });

    // Plafond de tokens par phase : borne max_tokens puis refus avant appel.
    const tokenFixture = await makeFixture();
    await configureQuota(tokenFixture);
    requests = [];
    handler = (_body, res) => json(res, 200, measured("ok", 3, 2, 5));
    const tokenLimits = {
      phases: {
        "project_creation.brief": { maxAttempts: 5, maxTotalTokens: 5, maxOutputTokens: 10 },
      },
    };
    const tokenSession = randomUUID();
    const consumed = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(tokenFixture, tokenSession, randomUUID(), {
        target: tokenFixture.target,
        limits: tokenLimits,
      }),
    );
    expect(consumed.status).toBe("completed");
    await expect(
      executeProjectAiAttemptWithPool(
        owner,
        baseInput(tokenFixture, tokenSession, randomUUID(), {
          target: tokenFixture.target,
          limits: tokenLimits,
        }),
      ),
    ).rejects.toBeInstanceOf(AiQuotaExceededError);
    expect(requests).toHaveLength(1);
    expect(await usageTotals(tokenFixture.org, tokenFixture)).toMatchObject({
      events: 1,
      budget: 5,
    });
  });

  it("refuse avant tout appel quand le quota IA natif de l'organisation est atteint", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture, 10);
    await owner.query(
      "UPDATE organization_ai_budgets SET tokens_used = 10 WHERE organization_id = $1",
      [fixture.org],
    );
    const attemptId = randomUUID();
    await expect(
      executeProjectAiAttemptWithPool(
        owner,
        baseInput(fixture, randomUUID(), attemptId, { target: fixture.target }),
      ),
    ).rejects.toBeInstanceOf(AiQuotaExceededError);
    expect(requests).toHaveLength(0);
    expect(
      (await owner.query("SELECT 1 FROM ai_usage_events WHERE attempt_id=$1", [attemptId]))
        .rowCount,
    ).toBe(0);
    expect((await usageTotals(fixture.org, fixture)).events).toBe(0);
  });

  it("isole les tentatives et compteurs entre organisations", async () => {
    const a = await makeFixture();
    const b = await makeFixture();
    await configureQuota(a);
    await configureQuota(b);
    handler = (_body, res) => json(res, 200, measured("ok", 10, 5, 15));
    const attemptA = randomUUID();
    const sessionA = randomUUID();
    const resultA = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(a, sessionA, attemptA, { target: a.target }),
    );
    expect(resultA.status).toBe("completed");
    // B ne peut pas réutiliser l'identifiant de tentative de A ni lire/réconcilier A.
    await expect(
      executeProjectAiAttemptWithPool(
        owner,
        baseInput(b, randomUUID(), attemptA, { target: b.target }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      reconcileProjectAiAttemptWithPool(owner, {
        organizationId: b.org,
        attemptId: attemptA,
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, quality: "measured" },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(requests).toHaveLength(1);
    const attemptB = randomUUID();
    const resultB = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(b, sessionA, attemptB, { target: b.target }),
    );
    expect(resultB.status).toBe("completed");
    expect(await usageTotals(a.org, a)).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: null,
    });
    expect(await usageTotals(b.org, b)).toEqual({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
      clusterAllocation: null,
    });
    const rowB = await attemptRow(attemptB);
    expect(rowB.attempt_number).toBe(1);
    expect(rowB.organization_id).toBe(b.org);
  });

  it("tient des totaux exacts journal/budget/allocations à travers mesuré, estimé, inconnu et réconcilié", async () => {
    const fixture = await makeFixture({ cluster: true });
    await configureQuota(fixture);
    const sessionId = randomUUID();
    const responses = [
      () => json(200 as never, 200, measured("measured", 10, 5, 15)),
      () => json({ writableEnded: false } as ServerResponse, 200, {}),
    ];
    void responses;
    const queue: Array<(res: ServerResponse) => void> = [
      (res) => json(res, 200, measured("measured", 10, 5, 15)),
      (res) =>
        json(res, 200, {
          choices: [{ message: { content: "estimated" }, finish_reason: "stop" }],
        }),
      (res) => json(res, 200, '{"invalid":'),
      (res) => json(res, 200, measured("reconciled", 12, 8, 20)),
    ];
    handler = (_body, res) => {
      const next = queue.shift();
      if (next) next(res);
      else json(res, 500, { error: "exhausted" });
    };
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const r1 = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, ids[0]!, { target: null }),
    );
    expect(r1.status).toBe("completed");
    const r2 = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, ids[1]!, { target: null }),
    );
    expect(r2.status).toBe("completed");
    const estimatedTotal = r2.status === "completed" ? r2.attempt.usage.totalTokens : -1;
    const r3 = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, ids[2]!, { target: null }),
    );
    expect(r3.status).toBe("failed");
    const reconciled = await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId: ids[2]!,
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20, quality: "measured" },
    });
    expect(reconciled.usage.quality).toBe("measured");
    const r4 = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(fixture, sessionId, ids[3]!, { target: null }),
    );
    expect(r4.status).toBe("completed");
    const expected = 15 + estimatedTotal + 20 + 20;
    expect(await usageTotals(fixture.org, fixture)).toEqual({
      events: 4,
      journalTotal: expected,
      budget: expected,
      modelAllocation: expected,
      clusterAllocation: expected,
    });
    const rows = (
      await owner.query<{
        attempt_id: string;
        attempt_number: number;
        usage_quality: string;
        accounting_state: string;
        total_tokens: number;
      }>(
        `SELECT attempt_id, attempt_number, usage_quality, accounting_state, total_tokens::int
           FROM ai_usage_events WHERE organization_id=$1 ORDER BY attempt_number`,
        [fixture.org],
      )
    ).rows;
    expect(rows.map((r) => r.attempt_number)).toEqual([1, 2, 3, 4]);
    expect(rows.map((r) => [r.usage_quality, r.accounting_state])).toEqual([
      ["measured", "recorded"],
      ["estimated", "recorded"],
      ["measured", "reconciled"],
      ["measured", "recorded"],
    ]);
    expect(rows.reduce((sum, row) => sum + Number(row.total_tokens), 0)).toBe(expected);
  });

  it("refuse une clé de tentative réutilisée dans un autre contexte et rejoue exactement sans appel même quota épuisé", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture, 15);
    handler = (_body, res) => json(res, 200, measured("ok", 10, 5, 15));
    const sessionId = randomUUID();
    const attemptId = randomUUID();
    const initial = baseInput(fixture, sessionId, attemptId, { target: fixture.target });
    const first = await executeProjectAiAttemptWithPool(owner, initial);
    expect(first.status).toBe("completed");
    expect(requests).toHaveLength(1);
    expect(await budgetState(fixture.org, fixture)).toMatchObject({
      budget: 15,
      model: 15,
    });
    // Rejeu exact alors que le budget est désormais épuisé : aucun appel, aucun débit.
    const replay = await executeProjectAiAttemptWithPool(owner, initial);
    expect(replay.status).toBe("already_recorded");
    expect(requests).toHaveLength(1);
    expect(await budgetState(fixture.org, fixture)).toMatchObject({
      budget: 15,
      model: 15,
    });
    // Autre acteur.
    const otherActor = await makeUser(owner, `${randomUUID()}@d1.test`);
    await expect(
      executeProjectAiAttemptWithPool(owner, {
        ...initial,
        actor: { id: otherActor, organizationId: fixture.org },
      }),
    ).rejects.toMatchObject({ status: 409 });
    // Autre session.
    await expect(
      executeProjectAiAttemptWithPool(owner, {
        ...initial,
        sessionId: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    // Autre phase.
    await expect(
      executeProjectAiAttemptWithPool(owner, {
        ...initial,
        phase: "project_creation.plan",
      }),
    ).rejects.toMatchObject({ status: 409 });
    // Autre cible (même fournisseur, autre modèle).
    await owner.query(
      `INSERT INTO ai_provider_models (organization_id, provider_id, model_id, label, source)
       VALUES ($1, $2, 'd1-other', 'D1 Other', 'manual')`,
      [fixture.org, fixture.providerId],
    );
    await expect(
      executeProjectAiAttemptWithPool(owner, {
        ...initial,
        target: { ...fixture.target, aiModel: "d1-other" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(requests).toHaveLength(1);
    expect(await usageTotals(fixture.org, fixture)).toMatchObject({
      events: 1,
      journalTotal: 15,
      budget: 15,
      modelAllocation: 15,
    });
    expect(await attemptRow(attemptId)).toMatchObject({
      actor_id: fixture.actorId,
      session_id: sessionId,
      phase: "project_creation.brief",
      model: "d1-model",
      total_tokens: 15,
    });

    // Rejeu d'une tentative incertaine alors que le quota est épuisé : aucun
    // nouvel appel, aucune exception de quota, aucun débit.
    const uncertainFixture = await makeFixture();
    await configureQuota(uncertainFixture, 15);
    requests = [];
    handler = (_body, res) => json(res, 200, '{"broken":');
    const uncertainSession = randomUUID();
    const uncertainAttempt = randomUUID();
    const uncertainInput = baseInput(uncertainFixture, uncertainSession, uncertainAttempt, {
      target: uncertainFixture.target,
    });
    const failed = await executeProjectAiAttemptWithPool(owner, uncertainInput);
    expect(failed.status).toBe("failed");
    await owner.query(
      "UPDATE organization_ai_budgets SET tokens_used = 15 WHERE organization_id=$1",
      [uncertainFixture.org],
    );
    const replayUncertain = await executeProjectAiAttemptWithPool(owner, uncertainInput);
    expect(replayUncertain.status).toBe("uncertain");
    expect(requests).toHaveLength(1);
    expect(await budgetState(uncertainFixture.org, uncertainFixture)).toMatchObject({
      budget: 15,
      model: 0,
    });
  });

  it("corrige le journal dans la même période puis après reset sans modifier les compteurs d'une nouvelle période", async () => {
    const fixture = await makeFixture();
    await configureQuota(fixture, 100_000);
    handler = (_body, res) => json(res, 200, '{"invalid":');
    const sessionId = randomUUID();
    const attemptSame = randomUUID();
    const attemptAfterManual = randomUUID();
    for (const attemptId of [attemptSame, attemptAfterManual]) {
      const result = await executeProjectAiAttemptWithPool(
        owner,
        baseInput(fixture, sessionId, attemptId, { target: fixture.target }),
      );
      expect(result.status).toBe("failed");
    }
    const initialPeriod = (await budgetState(fixture.org, fixture)).period;
    // Correction dans la même période : delta exact, puis correction ultérieure
    // (20 au lieu de 15) = +5 et non +20 ; idempotence ensuite.
    await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId: attemptSame,
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, quality: "measured" },
    });
    expect(await budgetState(fixture.org, fixture)).toEqual({
      budget: 15,
      model: 15,
      cluster: null,
      period: initialPeriod,
    });
    await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId: attemptSame,
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20, quality: "measured" },
    });
    expect(await budgetState(fixture.org, fixture)).toEqual({
      budget: 20,
      model: 20,
      cluster: null,
      period: initialPeriod,
    });
    await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId: attemptSame,
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20, quality: "measured" },
    });
    expect(await budgetState(fixture.org, fixture)).toMatchObject({ budget: 20, model: 20 });
    expect(await attemptRow(attemptSame)).toMatchObject({
      accounting_state: "reconciled",
      total_tokens: 20,
    });

    // Reset manuel : nouvelle période à 0 ; la correction d'une tentative de
    // l'ancienne période met à jour le journal mais pas les nouveaux compteurs.
    await pgOrganizationAiQuotaRepository(owner).resetBudget(fixture.org);
    const afterManualReset = await budgetState(fixture.org, fixture);
    expect(afterManualReset).toMatchObject({ budget: 0, model: 0 });
    expect(afterManualReset.period).not.toBe(initialPeriod);
    await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId: attemptAfterManual,
      usage: { promptTokens: 15, completionTokens: 10, totalTokens: 25, quality: "measured" },
    });
    expect(await budgetState(fixture.org, fixture)).toEqual(afterManualReset);
    expect(await attemptRow(attemptAfterManual)).toMatchObject({
      accounting_state: "reconciled",
      total_tokens: 25,
      usage_quality: "measured",
    });
    // Absence de double débit/idempotence après reset.
    await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: fixture.org,
      attemptId: attemptAfterManual,
      usage: { promptTokens: 15, completionTokens: 10, totalTokens: 25, quality: "measured" },
    });
    expect(await budgetState(fixture.org, fixture)).toEqual(afterManualReset);
    expect(
      (
        await owner.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM ai_usage_events WHERE organization_id=$1",
          [fixture.org],
        )
      ).rows[0],
    ).toEqual({ n: 2 });

    // Renouvellement automatique (durée dépassée) : le reset automatique ouvre
    // une nouvelle période et la correction historique ne la débite pas.
    const autoFixture = await makeFixture();
    await configureQuota(autoFixture, 100_000);
    requests = [];
    handler = (_body, res) => json(res, 200, '{"invalid":');
    const autoAttempt = randomUUID();
    const autoResult = await executeProjectAiAttemptWithPool(
      owner,
      baseInput(autoFixture, randomUUID(), autoAttempt, { target: autoFixture.target }),
    );
    expect(autoResult.status).toBe("failed");
    await owner.query(
      `UPDATE organization_ai_budgets
          SET token_reset_mode='duration', token_reset_days=1,
              token_period_started_at = now() - interval '2 days',
              tokens_used = 7
        WHERE organization_id=$1`,
      [autoFixture.org],
    );
    await owner.query(
      "UPDATE organization_ai_allocations SET tokens_used = 7 WHERE organization_id=$1",
      [autoFixture.org],
    );
    const beforeAutoCorrection = await budgetState(autoFixture.org, autoFixture);
    expect(beforeAutoCorrection.budget).toBe(7);
    await reconcileProjectAiAttemptWithPool(owner, {
      organizationId: autoFixture.org,
      attemptId: autoAttempt,
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30, quality: "measured" },
    });
    const afterAutoCorrection = await budgetState(autoFixture.org, autoFixture);
    expect(afterAutoCorrection).toMatchObject({ budget: 0, model: 0 });
    expect(afterAutoCorrection.period).not.toBe(beforeAutoCorrection.period);
    expect(await attemptRow(autoAttempt)).toMatchObject({
      accounting_state: "reconciled",
      total_tokens: 30,
    });
  });
});
