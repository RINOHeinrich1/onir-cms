import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeProjectAiAttemptWithPool } from "@/infrastructure/ai/project-ai-execution";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { sealAiKey } from "@/lib/ai-crypto";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

const ENABLED =
  process.env.ONIR_UI05_D1_DEEPSEEK_QUALIFICATION === "1" &&
  typeof process.env.DEEPSEEK_API_KEY === "string" &&
  process.env.DEEPSEEK_API_KEY.trim() !== "";
const qualificationDescribe = ENABLED ? describe : describe.skip;
const MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
const BASE_URL = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1";
const previousEnv = new Map<string, string | undefined>();
const envKeys = ["AI_PROVIDER_KEY", "AI_REQUEST_TIMEOUT_MS"] as const;

let owner: Pool;
let realFetch: typeof fetch;

qualificationDescribe(
  "UI05-D1 — qualification DeepSeek réelle (données synthétiques, local uniquement)",
  () => {
    beforeAll(async () => {
      const url = new URL(testDatabaseUrl());
      if (
        process.env.ONIR_UI05_D1_DEEPSEEK_ALLOW_RESET !== "1" ||
        url.pathname !== "/onir_ui05_d1_deepseek_test" ||
        !["127.0.0.1", "localhost"].includes(url.hostname)
      )
        throw new Error(
          "Base locale jetable onir_ui05_d1_deepseek_test et ONIR_UI05_D1_DEEPSEEK_ALLOW_RESET=1 requis",
        );
      for (const key of envKeys) previousEnv.set(key, process.env[key]);
      process.env.AI_PROVIDER_KEY = "b".repeat(64);
      delete process.env.AI_REQUEST_TIMEOUT_MS;
      owner = await setupDb();
      realFetch = globalThis.fetch;
    });

    afterAll(async () => {
      globalThis.fetch = realFetch;
      await owner?.end();
      for (const [key, value] of previousEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it("appelle réellement DeepSeek, comptabilise l'usage et rejoue sans nouvel appel", async () => {
      const apiKey = process.env.DEEPSEEK_API_KEY!.trim();
      const org = await makeOrganization(owner, `DeepSeek local ${randomUUID()}`);
      const actorId = randomUUID();
      const sealed = sealAiKey(apiKey);
      const provider = (
        await owner.query<{ id: string }>(
          `INSERT INTO ai_providers
           (organization_id, label, preset, dialect, base_url,
            api_key_ciphertext, api_key_iv, api_key_tag, api_key_hint)
         VALUES ($1, 'DeepSeek', 'deepseek', 'openai', $2, $3, $4, $5, 'hint')
         RETURNING id`,
          [org, BASE_URL, sealed.ciphertext, sealed.iv, sealed.tag],
        )
      ).rows[0]!;
      await owner.query(
        `INSERT INTO ai_provider_models (organization_id, provider_id, model_id, label, source)
       VALUES ($1, $2, $3, $3, 'manual')`,
        [org, provider.id, MODEL],
      );
      const quotas = pgOrganizationAiQuotaRepository(owner);
      await quotas.saveLimits(org, {
        maxChatbots: null,
        maxTokens: 100_000,
        maxMessages: null,
        messageLimitPolicy: "block",
        tokenResetMode: "manual",
        tokenResetDays: null,
        allocations: [
          { target: { kind: "model", providerId: provider.id, model: MODEL }, maxTokens: 100_000 },
        ],
      });
      const target = {
        organizationId: org,
        aiProviderId: provider.id,
        aiModel: MODEL,
        aiClusterId: null,
      };
      const sessionId = randomUUID();
      const limits = {
        session: { maxAttempts: 5 },
        defaultPhase: { maxAttempts: 4, maxOutputTokens: 200 },
        phases: { "project_creation.brief": { maxAttempts: 2, maxOutputTokens: 200 } },
      };
      let fetchCount = 0;
      let lastRequestModel: string | null = null;
      let lastResponseModel: string | null = null;
      let lastResponseUsage: Record<string, unknown> | null = null;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCount += 1;
        if (typeof init?.body === "string") {
          const body = JSON.parse(init.body) as { model?: unknown };
          lastRequestModel = typeof body.model === "string" ? body.model : null;
        }
        const response = await realFetch(input, init);
        try {
          const parsed = (await response.clone().json()) as {
            model?: unknown;
            usage?: Record<string, unknown>;
          };
          lastResponseModel = typeof parsed.model === "string" ? parsed.model : null;
          lastResponseUsage = parsed.usage ?? null;
        } catch {
          lastResponseModel = null;
          lastResponseUsage = null;
        }
        return response;
      }) as typeof fetch;

      const totals = async () => {
        const journal = (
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
        ).rows[0]!;
        const allocation = (
          await owner.query<{ tokens_used: string }>(
            `SELECT tokens_used::text FROM organization_ai_allocations
            WHERE organization_id=$1 AND target_kind='model' AND provider_id=$2 AND model=$3`,
            [org, provider.id, MODEL],
          )
        ).rows[0]!;
        return {
          events: journal.n,
          journal: Number(journal.total),
          budget: Number(budget.tokens_used),
          allocation: Number(allocation.tokens_used),
        };
      };

      const attempt1 = randomUUID();
      const input1 = {
        actor: { id: actorId, organizationId: org },
        sessionId,
        phase: "project_creation.brief",
        attemptKey: attempt1,
        routingUsage: "assistant" as const,
        target,
        system:
          "Test synthétique local. Réponds uniquement par un objet JSON valide, sans texte autour.",
        messages: [
          {
            role: "user" as const,
            content:
              'Retourne exactement cet objet JSON synthétique : {"ok": true, "tenant": "demo-local"}',
          },
        ],
        structured: true,
        maxTokens: 80,
        limits,
      };
      const first = await executeProjectAiAttemptWithPool(owner, input1);
      expect(first.status).toBe("completed");
      if (first.status !== "completed") throw new Error("appel DeepSeek réel non complété");
      expect(fetchCount).toBe(1);
      expect(lastRequestModel).toBe(MODEL);
      expect(lastResponseModel === null || lastResponseModel === MODEL).toBe(true);
      expect(JSON.parse(first.content)).toMatchObject({ ok: true, tenant: "demo-local" });
      expect(first.attempt.providerId).toBe(provider.id);
      expect(first.attempt.model).toBe(MODEL);
      expect(first.attempt.clusterId).toBeNull();
      expect(first.attempt.usage.quality).toBe("measured");
      expect(first.attempt.usage.totalTokens).toBeGreaterThan(0);
      expect(lastResponseUsage).not.toBeNull();
      const afterFirst = await totals();
      expect(afterFirst).toEqual({
        events: 1,
        journal: first.attempt.usage.totalTokens,
        budget: first.attempt.usage.totalTokens,
        allocation: first.attempt.usage.totalTokens,
      });
      const row = (
        await owner.query<Record<string, unknown>>(
          "SELECT * FROM ai_usage_events WHERE attempt_id=$1",
          [attempt1],
        )
      ).rows[0]!;
      const telemetry = JSON.stringify(row);
      expect(telemetry).not.toContain(apiKey);
      expect(telemetry).not.toContain("demo-local");
      expect(telemetry).not.toContain("Test synthétique local");

      // Rejeu exact de la même tentative : aucun nouvel appel HTTP, aucun débit.
      const replay = await executeProjectAiAttemptWithPool(owner, input1);
      expect(replay.status).toBe("already_recorded");
      expect(fetchCount).toBe(1);
      expect(await totals()).toEqual(afterFirst);

      // Sortie non-JSON synthétique : les tokens réellement consommés sont
      // comptabilisés même si le contenu n'est pas un JSON exploitable.
      const attempt2 = randomUUID();
      const input2 = {
        actor: { id: actorId, organizationId: org },
        sessionId,
        phase: "project_creation.brief",
        attemptKey: attempt2,
        routingUsage: "assistant" as const,
        target,
        system:
          "Test synthétique local. N'utilise aucun JSON, aucun guillemet et aucune accolade. Écris exactement les trois mots français séparés par des espaces : pomme rouge jardin.",
        messages: [{ role: "user" as const, content: "Donne le texte synthétique demandé." }],
        maxTokens: 40,
        limits,
      };
      const second = await executeProjectAiAttemptWithPool(owner, input2);
      expect(second.status).toBe("completed");
      if (second.status !== "completed") throw new Error("second appel DeepSeek non complété");
      expect(fetchCount).toBe(2);
      expect(() => JSON.parse(second.content)).toThrow();
      expect(second.attempt.usage.quality).toBe("measured");
      expect(second.attempt.usage.totalTokens).toBeGreaterThan(0);
      expect(second.attempt.attemptNumber).toBe(2);
      const afterSecond = await totals();
      expect(afterSecond).toEqual({
        events: 2,
        journal: first.attempt.usage.totalTokens + second.attempt.usage.totalTokens,
        budget: first.attempt.usage.totalTokens + second.attempt.usage.totalTokens,
        allocation: first.attempt.usage.totalTokens + second.attempt.usage.totalTokens,
      });
      expect(fetchCount).toBe(2);
    });
  },
);
