import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { frameProjectBrief } from "@/application/use-cases/project-bundle/frame-project-brief";
import { generateProjectSpec } from "@/application/use-cases/project-bundle/generate-project-spec";
import { confirmProjectCreationRevision } from "@/application/use-cases/project-bundle/project-creation-revisions";
import { pgAiUsageRepository } from "@/infrastructure/db/ai-usage-repository";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { pgProjectFramingDependencies } from "@/infrastructure/project-bundle/project-framing";
import { pgProjectSpecGenerationDependencies } from "@/infrastructure/project-bundle/project-spec-generation";
import { sealAiKey } from "@/lib/ai-crypto";
import {
  catalogManifest,
  ENTRY,
  importedRow,
  recommendation,
} from "../helpers/project-template-catalog";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

const ENABLED =
  process.env.ONIR_UI05_D3_DEEPSEEK_QUALIFICATION === "1" &&
  typeof process.env.DEEPSEEK_API_KEY === "string" &&
  process.env.DEEPSEEK_API_KEY.trim() !== "";
const qualificationDescribe = ENABLED ? describe : describe.skip;
const MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
const BASE_URL = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1";
const previous = new Map<string, string | undefined>();
const envKeys = ["AI_PROVIDER_KEY", "STORAGE_DRIVER", "MEDIA_DIR"] as const;

let owner: Pool;
let runtime: Pool;
let localServer: Server;
let localEndpoint = "";
let mediaDir = "";
let realFetch: typeof fetch;

qualificationDescribe(
  "UI05-D3 — génération réelle de ProjectSpec via DeepSeek (synthétique, local)",
  () => {
    beforeAll(async () => {
      const url = new URL(testDatabaseUrl());
      if (
        process.env.ONIR_UI05_D3_DEEPSEEK_ALLOW_RESET !== "1" ||
        url.pathname !== "/onir_ui05_d3_deepseek_test" ||
        !["127.0.0.1", "localhost"].includes(url.hostname)
      )
        throw new Error(
          "Base locale jetable onir_ui05_d3_deepseek_test et ONIR_UI05_D3_DEEPSEEK_ALLOW_RESET=1 requis",
        );
      for (const key of envKeys) previous.set(key, process.env[key]);
      process.env.AI_PROVIDER_KEY = "f".repeat(64);
      process.env.STORAGE_DRIVER = "disk";
      mediaDir = await mkdtemp(join(tmpdir(), "onir-d3-deepseek-spec-"));
      process.env.MEDIA_DIR = mediaDir;
      realFetch = globalThis.fetch;
      localServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        let raw = "";
        for await (const chunk of req) raw += String(chunk);
        const body = JSON.parse(raw) as { messages?: { content?: string }[] };
        const user = body.messages?.[body.messages.length - 1]?.content ?? "";
        // Local deterministic framing response only (not the real qualification call).
        const framing = {
          brief: {
            briefVersion: 1,
            name: "Assistant interne synthétique",
            objective: "Répondre aux collaborateurs sur des documents synthétiques",
            audience: "Collaborateurs internes synthétiques",
            orientation: "assistant",
            requestedCapabilities: ["assistant", "knowledge"],
            existingResourceRefs: [],
            preferredTemplate: null,
          },
          framing: {
            orientations: ["assistant"],
            intentions: ["Obtenir un assistant interne synthétique"],
            assumptions: [],
            openQuestions: [],
            unsupportedPromises: [],
            feasibility: "supported",
            criteria: {
              surface: "page",
              identificationMode: "internal",
              requiredCapabilities: ["messages", "knowledge"],
              requiredContracts: [],
            },
            resourceIntents: [],
            decisions: [],
          },
        };
        void user;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(framing) }, finish_reason: "stop" }],
            usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
          }),
        );
      });
      await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));
      localEndpoint = `http://127.0.0.1:${(localServer.address() as AddressInfo).port}/v1`;
      owner = await setupDb();
      runtime = new Pool({
        connectionString: testDatabaseUrl(),
        options: "-c role=onir_app",
        max: 6,
      });
    });

    afterAll(async () => {
      globalThis.fetch = realFetch;
      await new Promise<void>((resolve) => localServer.close(() => resolve()));
      await runtime?.end();
      await owner?.end();
      if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it("génère un ProjectSpec valide via le DeepSeek réel, mesure l'usage et rejoue sans appel", async () => {
      const apiKey = process.env.DEEPSEEK_API_KEY!.trim();
      const org = await makeOrganization(owner, `DeepSeek D3 local ${randomUUID()}`);
      const userId = await makeUser(owner, `${randomUUID()}@d3.test`);
      await addMembership(owner, org, userId, "admin");
      const actor: Actor = { id: userId, organizationId: org, role: "admin", isSuperAdmin: false };

      const localSealed = sealAiKey("sk-local-deterministic-framing-only");
      const localProvider = (
        await owner.query<{ id: string }>(
          `INSERT INTO ai_providers (organization_id,label,preset,dialect,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
         VALUES ($1,'Local deterministic','custom','openai',$2,$3,$4,$5,'hint') RETURNING id`,
          [org, localEndpoint, localSealed.ciphertext, localSealed.iv, localSealed.tag],
        )
      ).rows[0]!;
      await owner.query(
        `INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label,source)
       VALUES ($1,$2,'local-frame','Local Frame','manual')`,
        [org, localProvider.id],
      );
      const realSealed = sealAiKey(apiKey);
      const realProvider = (
        await owner.query<{ id: string }>(
          `INSERT INTO ai_providers (organization_id,label,preset,dialect,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
         VALUES ($1,'DeepSeek','deepseek','openai',$2,$3,$4,$5,'hint') RETURNING id`,
          [org, BASE_URL, realSealed.ciphertext, realSealed.iv, realSealed.tag],
        )
      ).rows[0]!;
      await owner.query(
        `INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label,source)
       VALUES ($1,$2,$3,$3,'manual')`,
        [org, realProvider.id, MODEL],
      );
      const usage = pgAiUsageRepository(owner);
      await usage.setDefault(
        org,
        "assistant",
        { kind: "model", providerId: localProvider.id, model: "local-frame" },
        null,
      );
      await pgOrganizationAiQuotaRepository(owner).saveLimits(org, {
        maxChatbots: null,
        maxTokens: 1_000_000,
        maxMessages: null,
        messageLimitPolicy: "block",
        tokenResetMode: "manual",
        tokenResetDays: null,
        allocations: [
          {
            target: { kind: "model", providerId: realProvider.id, model: MODEL },
            maxTokens: 1_000_000,
          },
          {
            target: { kind: "model", providerId: localProvider.id, model: "local-frame" },
            maxTokens: 1_000_000,
          },
        ],
      });

      const templateKey = "generic-assistant-d3";
      const raw = catalogManifest(templateKey, {
        recommendation: { ...recommendation },
        capabilities: ["messages", "knowledge", "theme"],
        identificationModes: ["internal", "registered"],
        data: undefined,
      });
      const row = importedRow(
        templateKey,
        { assigned: true },
        {
          recommendation: { ...recommendation },
          capabilities: ["messages", "knowledge", "theme"],
          identificationModes: ["internal", "registered"],
          data: undefined,
        },
      );
      const template = (
        await owner.query<{ id: string }>(
          "INSERT INTO visual_templates(key,name) VALUES($1,$2) RETURNING id",
          [templateKey, row.name],
        )
      ).rows[0]!;
      const version = (
        await owner.query<{ id: string }>(
          `INSERT INTO visual_template_versions(template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'ok') RETURNING id`,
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
      ).rows[0]!;
      await owner.query(
        "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2)",
        [org, template.id],
      );
      for (const [path, bytes] of [
        ["onirtech.template.json", Buffer.from(JSON.stringify(raw))],
        ["index.js", Buffer.from(ENTRY)],
      ] as const) {
        const storageKey = `${randomUUID()}.${path.endsWith(".json") ? "json" : "js"}`;
        await writeFile(join(mediaDir, storageKey), bytes, { flag: "wx" });
        await owner.query(
          "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES($1,$2,$3,$4,$5,$6)",
          [
            version.id,
            path,
            storageKey,
            createHash("sha256").update(bytes).digest("hex"),
            bytes.length,
            path.endsWith(".json") ? "application/json" : "application/octet-stream",
          ],
        );
      }

      const sessionId = randomUUID();
      const framed = await frameProjectBrief(pgProjectFramingDependencies(runtime), actor, {
        sessionId,
        request:
          "Assistant interne synthétique pour les collaborateurs sur documents synthétiques.",
        target: {
          organizationId: org,
          aiProviderId: localProvider.id,
          aiModel: "local-frame",
          aiClusterId: null,
        },
      });
      expect(framed.status).not.toBe("refused");
      const confirmed = await confirmProjectCreationRevision(
        pgProjectFramingDependencies(runtime),
        actor,
        {
          sessionId,
          revisionId: framed.revision.id,
          expectedRevision: framed.revision.revisionNumber,
        },
      );
      const revisionId = confirmed.revision.id;

      // Bascule de la route assistant vers le DeepSeek réel pour le seul appel D3.
      await usage.setDefault(
        org,
        "assistant",
        { kind: "model", providerId: realProvider.id, model: MODEL },
        null,
      );
      const baseline = Number(
        (
          await owner.query<{ tokens_used: string }>(
            "SELECT tokens_used::text FROM organization_ai_allocations WHERE organization_id=$1 AND provider_id=$2 AND model=$3",
            [org, realProvider.id, MODEL],
          )
        ).rows[0]?.tokens_used ?? "0",
      );
      let deepseekCalls = 0;
      let requestModel: string | null = null;
      let responseModel: string | null = null;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
        deepseekCalls += 1;
        if (typeof init?.body === "string") {
          const parsed = JSON.parse(init.body) as { model?: unknown };
          requestModel = typeof parsed.model === "string" ? parsed.model : null;
        }
        const response = await realFetch(input, init);
        try {
          const parsed = (await response.clone().json()) as { model?: unknown };
          responseModel = typeof parsed.model === "string" ? parsed.model : null;
        } catch {
          responseModel = null;
        }
        return response;
      }) as typeof fetch;
      const result = await generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        actor,
        {
          sessionId,
          revisionId,
          selectedTemplate: {
            publisherId: "onirtech",
            key: templateKey,
            version: "1.0.0",
            confirmed: true,
          },
        },
      );
      expect(result.status).toBe("spec_valid");
      expect(deepseekCalls).toBe(1);
      expect(requestModel).toBe(MODEL);
      expect(responseModel === null || responseModel === MODEL).toBe(true);
      expect(result.bundle).not.toBeNull();
      const parsed = parseProjectBundle(JSON.stringify(result.bundle));
      expect(parsed.ok).toBe(true);
      expect(result.ai).toMatchObject({ usageQuality: "measured" });
      expect(result.ai?.totalTokens).toBeGreaterThan(0);
      expect(result.ai?.model).toBe(MODEL);
      const allocation = Number(
        (
          await owner.query<{ tokens_used: string }>(
            "SELECT tokens_used::text FROM organization_ai_allocations WHERE organization_id=$1 AND provider_id=$2 AND model=$3",
            [org, realProvider.id, MODEL],
          )
        ).rows[0]!.tokens_used,
      );
      expect(allocation - baseline).toBe(result.ai?.totalTokens);
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(apiKey);
      const stored = (
        await owner.query<{ result: unknown }>(
          "SELECT result FROM project_spec_generations WHERE organization_id=$1",
          [org],
        )
      ).rows[0]!;
      expect(JSON.stringify(stored.result)).not.toContain(apiKey);

      const replay = await generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        actor,
        {
          sessionId,
          revisionId,
          selectedTemplate: {
            publisherId: "onirtech",
            key: templateKey,
            version: "1.0.0",
            confirmed: true,
          },
        },
      );
      expect(replay.replayed).toBe(true);
      expect(replay.bundle).toEqual(result.bundle);
      expect(deepseekCalls).toBe(1);
    });
  },
);
