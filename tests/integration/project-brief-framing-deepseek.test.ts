import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { frameProjectBriefWithPool } from "@/infrastructure/project-bundle/project-framing";
import { sealAiKey } from "@/lib/ai-crypto";
import { importedRow } from "../helpers/project-template-catalog";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

const ENABLED =
  process.env.ONIR_UI05_D2_DEEPSEEK_QUALIFICATION === "1" &&
  typeof process.env.DEEPSEEK_API_KEY === "string" &&
  process.env.DEEPSEEK_API_KEY.trim() !== "";
const qualificationDescribe = ENABLED ? describe : describe.skip;
const MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
const BASE_URL = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1";
const previous = new Map<string, string | undefined>();

let owner: Pool;
let realFetch: typeof fetch;

qualificationDescribe("UI05-D2 — cadrage réel DeepSeek (synthétique, local uniquement)", () => {
  beforeAll(async () => {
    const url = new URL(testDatabaseUrl());
    if (
      process.env.ONIR_UI05_D2_DEEPSEEK_ALLOW_RESET !== "1" ||
      url.pathname !== "/onir_ui05_d2_deepseek_test" ||
      !["127.0.0.1", "localhost"].includes(url.hostname)
    )
      throw new Error(
        "Base locale jetable onir_ui05_d2_deepseek_test et ONIR_UI05_D2_DEEPSEEK_ALLOW_RESET=1 requis",
      );
    previous.set("AI_PROVIDER_KEY", process.env.AI_PROVIDER_KEY);
    process.env.AI_PROVIDER_KEY = "d".repeat(64);
    realFetch = globalThis.fetch;
    owner = await setupDb();
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await owner?.end();
    const value = previous.get("AI_PROVIDER_KEY");
    if (value === undefined) delete process.env.AI_PROVIDER_KEY;
    else process.env.AI_PROVIDER_KEY = value;
  });

  it("produit un brief validé, des recommandations et une consommation exacte, puis reprend sans second appel", async () => {
    const apiKey = process.env.DEEPSEEK_API_KEY!.trim();
    const org = await makeOrganization(owner, `DeepSeek D2 local ${randomUUID()}`);
    const userId = await makeUser(owner, `${randomUUID()}@d2.test`);
    await addMembership(owner, org, userId, "admin");
    const actor: Actor = { id: userId, organizationId: org, role: "admin", isSuperAdmin: false };
    const sealed = sealAiKey(apiKey);
    const provider = (
      await owner.query<{ id: string }>(
        `INSERT INTO ai_providers
           (organization_id,label,preset,dialect,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
         VALUES ($1,'DeepSeek','deepseek','openai',$2,$3,$4,$5,'hint') RETURNING id`,
        [org, BASE_URL, sealed.ciphertext, sealed.iv, sealed.tag],
      )
    ).rows[0]!;
    await owner.query(
      `INSERT INTO ai_provider_models (organization_id,provider_id,model_id,label,source)
       VALUES ($1,$2,$3,$3,'manual')`,
      [org, provider.id, MODEL],
    );
    await pgOrganizationAiQuotaRepository(owner).saveLimits(org, {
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
    const templateKey = "generic-assistant";
    const row = importedRow(
      templateKey,
      { assigned: true },
      {
        capabilities: ["messages", "knowledge", "theme", "data", "modelForm"],
        identificationModes: ["anonymous", "contact", "otp", "internal", "registered"],
        recommendation: {
          scope: "generalist",
          orientations: ["assistant", "website", "business-monitoring"],
        },
      },
    );
    const template = (
      await owner.query<{ id: string }>(
        "INSERT INTO visual_templates(key,name,owner_organization_id) VALUES($1,$2,NULL) RETURNING id",
        [templateKey, row.name],
      )
    ).rows[0]!;
    await owner.query(
      `INSERT INTO visual_template_versions
         (template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'ok')`,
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
    );
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2)",
      [org, template.id],
    );

    let fetchCount = 0;
    let responseModel: string | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      const response = await realFetch(input, init);
      try {
        const parsed = (await response.clone().json()) as { model?: unknown };
        responseModel = typeof parsed.model === "string" ? parsed.model : null;
      } catch {
        responseModel = null;
      }
      return response;
    }) as typeof fetch;

    const sessionId = randomUUID();
    const input = {
      sessionId,
      request:
        "Je veux un assistant interne synthétique pour répondre aux questions des collaborateurs à partir de documents internes synthétiques.",
      target: {
        organizationId: org,
        aiProviderId: provider.id,
        aiModel: MODEL,
        aiClusterId: null,
      },
    };
    const result = await frameProjectBriefWithPool(owner, actor, input);
    expect(fetchCount).toBe(1);
    expect(responseModel === null || responseModel === MODEL).toBe(true);
    expect(result.replayed).toBe(false);
    expect(result.status).not.toBe("refused");
    expect(result.brief.orientation).toBe("assistant");
    expect(result.brief.objective.length).toBeGreaterThan(0);
    expect(result.ai).toMatchObject({ usageQuality: "measured" });
    expect(result.ai.totalTokens).toBeGreaterThan(0);
    expect(result.ai.model).toBe(MODEL);
    expect(result.recommendations.some((entry) => entry.identity.key === templateKey)).toBe(true);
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
    ).rows[0]!;
    const allocation = (
      await owner.query<{ tokens_used: string }>(
        `SELECT tokens_used::text FROM organization_ai_allocations
          WHERE organization_id=$1 AND target_kind='model' AND provider_id=$2 AND model=$3`,
        [org, provider.id, MODEL],
      )
    ).rows[0]!;
    expect({
      events: events.n,
      journal: Number(events.total),
      budget: Number(budget.tokens_used),
      allocation: Number(allocation.tokens_used),
    }).toEqual({
      events: 1,
      journal: result.ai.totalTokens,
      budget: result.ai.totalTokens,
      allocation: result.ai.totalTokens,
    });
    const stored = (
      await owner.query<{ result: unknown }>(
        "SELECT result FROM project_brief_framings WHERE organization_id=$1 AND session_id=$2",
        [org, sessionId],
      )
    ).rows[0]!;
    expect(JSON.stringify(stored.result)).not.toContain(apiKey);
    expect(JSON.stringify(result)).not.toContain(apiKey);

    const replay = await frameProjectBriefWithPool(owner, actor, input);
    expect(replay.replayed).toBe(true);
    expect(replay.brief).toEqual(result.brief);
    expect(fetchCount).toBe(1);
    const afterReplay = (
      await owner.query<{ n: number; total: string }>(
        "SELECT count(*)::int AS n, COALESCE(sum(total_tokens),0)::text AS total FROM ai_usage_events WHERE organization_id=$1",
        [org],
      )
    ).rows[0]!;
    expect({ events: afterReplay.n, journal: Number(afterReplay.total) }).toEqual({
      events: 1,
      journal: result.ai.totalTokens,
    });
  });
});
