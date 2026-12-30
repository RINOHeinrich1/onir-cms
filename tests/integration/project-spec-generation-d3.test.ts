import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { BadGatewayError, ForbiddenError } from "@/application/errors";
import { frameProjectBrief } from "@/application/use-cases/project-bundle/frame-project-brief";
import { generateProjectSpec } from "@/application/use-cases/project-bundle/generate-project-spec";
import { parseCatalogCriteria } from "@/domain/project-template-catalog";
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
import { ficheContract } from "../helpers/project-views";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

const SECRET_API_KEY = "sk-d3-secret-provider-key";
let owner: Pool;
let runtime: Pool;
let server: Server;
let endpoint = "";
let handler: (
  body: Record<string, unknown>,
  res: ServerResponse,
  index: number,
) => void | Promise<void>;
let requests: Record<string, unknown>[] = [];
let mediaDir = "";
const previous = new Map<string, string | undefined>();
const envKeys = ["AI_PROVIDER_KEY", "STORAGE_DRIVER", "MEDIA_DIR"] as const;

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05_D3_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05_d3_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw new Error("Base locale jetable onir_ui05_d3_test et ONIR_UI05_D3_ALLOW_RESET=1 requis");
  for (const key of envKeys) previous.set(key, process.env[key]);
  process.env.AI_PROVIDER_KEY = "e".repeat(64);
  process.env.STORAGE_DRIVER = "disk";
  mediaDir = await mkdtemp(join(tmpdir(), "onir-d3-spec-"));
  process.env.MEDIA_DIR = mediaDir;
  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push(body);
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
  runtime = new Pool({
    connectionString: testDatabaseUrl(),
    options: "-c role=onir_app",
    max: 8,
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await runtime?.end();
  await owner?.end();
  if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(async () => {
  requests = [];
  if (owner) {
    await owner.query("DELETE FROM visual_template_assets");
    await owner.query("DELETE FROM organization_visual_templates");
    await owner.query("DELETE FROM visual_template_versions");
    await owner.query("DELETE FROM visual_templates");
  }
  handler = (_body, res) => {
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"no handler"}');
  };
});

function json(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
function respond(content: unknown, total = 100, prompt = 60, completion = 40) {
  return (_body: Record<string, unknown>, res: ServerResponse) =>
    json(res, 200, {
      choices: [
        {
          message: {
            content: typeof content === "string" ? content : JSON.stringify(content),
          },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: total,
      },
    });
}

type Fixture = {
  org: string;
  actor: Actor;
  providerId: string;
  model: string;
  target: { organizationId: string; aiProviderId: string; aiModel: string; aiClusterId: null };
  sessionId: string;
};

async function makeFixture(role: Actor["role"] = "admin"): Promise<Fixture> {
  const org = await makeOrganization(owner, `D3 org ${randomUUID()}`);
  const userId = await makeUser(owner, `${randomUUID()}@d3.test`);
  await addMembership(owner, org, userId, role ?? "admin");
  const actor: Actor = { id: userId, organizationId: org, role, isSuperAdmin: false };
  const sealed = sealAiKey(SECRET_API_KEY);
  const provider = (
    await owner.query<{ id: string }>(
      `INSERT INTO ai_providers (organization_id,label,preset,dialect,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
       VALUES ($1,'D3 Provider','custom','openai',$2,$3,$4,$5,'hint') RETURNING id`,
      [org, endpoint, sealed.ciphertext, sealed.iv, sealed.tag],
    )
  ).rows[0]!;
  const model = "d3-model";
  await owner.query(
    `INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label,source)
     VALUES ($1,$2,$3,'D3 Model','manual')`,
    [org, provider.id, model],
  );
  await pgAiUsageRepository(owner).setDefault(
    org,
    "assistant",
    { kind: "model", providerId: provider.id, model },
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
      { target: { kind: "model", providerId: provider.id, model }, maxTokens: 1_000_000 },
    ],
  });
  return {
    org,
    actor,
    providerId: provider.id,
    model,
    target: { organizationId: org, aiProviderId: provider.id, aiModel: model, aiClusterId: null },
    sessionId: randomUUID(),
  };
}

async function seedTemplate(options: {
  org?: string | null;
  key: string;
  assignedTo?: string | null;
  ownerOrganizationId?: string | null;
  versionDisabled?: boolean;
  templateDisabled?: boolean;
  healthStatus?: "ok" | "error" | "unknown";
  extra?: Record<string, unknown>;
  withPackage?: boolean;
}): Promise<{ templateId: string; versionId: string }> {
  const ownerOrganizationId = options.ownerOrganizationId ?? null;
  const explicitExtra = options.extra ?? {};
  const caps = Array.isArray(explicitExtra.capabilities)
    ? (explicitExtra.capabilities as unknown[])
    : null;
  const extra =
    caps !== null && !caps.includes("data") && explicitExtra.data === undefined
      ? { ...explicitExtra, data: undefined }
      : explicitExtra;
  const raw = catalogManifest(options.key, {
    recommendation: { ...recommendation },
    ...extra,
  });
  const row = importedRow(
    options.key,
    {
      ownerOrganizationId,
      versionDisabled: options.versionDisabled ?? false,
      templateDisabled: options.templateDisabled ?? false,
      healthStatus: options.healthStatus ?? "ok",
    },
    extra,
  );
  const template = (
    await owner.query<{ id: string }>(
      "INSERT INTO visual_templates(key,name,owner_organization_id,disabled_at) VALUES($1,$2,$3,$4) RETURNING id",
      [options.key, row.name, ownerOrganizationId, options.templateDisabled ? new Date() : null],
    )
  ).rows[0]!;
  const version = (
    await owner.query<{ id: string }>(
      `INSERT INTO visual_template_versions(template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status,disabled_at)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10) RETURNING id`,
      [
        template.id,
        row.version,
        row.hostProtocol,
        row.trustLevel,
        row.mode,
        JSON.stringify(row.manifest),
        row.entry,
        row.integrity,
        row.healthStatus,
        options.versionDisabled ? new Date() : null,
      ],
    )
  ).rows[0]!;
  if (options.assignedTo) {
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2)",
      [options.assignedTo, template.id],
    );
  }
  if (options.withPackage !== false) {
    const files: [string, Buffer, string][] = [
      ["onirtech.template.json", Buffer.from(JSON.stringify(raw)), "application/json"],
      ["index.js", Buffer.from(ENTRY), "application/octet-stream"],
    ];
    for (const [path, bytes, contentType] of files) {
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
          contentType,
        ],
      );
    }
  }
  return { templateId: template.id, versionId: version.id };
}

function framingOutput(
  requests: {
    name?: string;
    orientation?: string | null;
    orientations?: string[];
    criteria?: Record<string, unknown>;
    capabilities?: string[];
    assumptions?: string[];
    openQuestions?: unknown[];
    unsupportedPromises?: unknown[];
    feasibility?: string;
  } = {},
) {
  const criteria = {
    surface: "page",
    identificationMode: "internal",
    requiredCapabilities: ["messages"],
    requiredContracts: [],
    ...requests.criteria,
  };
  return {
    brief: {
      briefVersion: 1,
      name: requests.name ?? "Assistant synthétique",
      objective: "Répondre aux demandes synthétiques",
      audience: "Équipe synthétique",
      orientation: requests.orientation === undefined ? "assistant" : requests.orientation,
      requestedCapabilities: requests.capabilities ?? ["assistant", "knowledge"],
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: requests.orientations ?? ["assistant"],
      intentions: ["Obtenir un projet synthétique conforme"],
      assumptions: requests.assumptions ?? [],
      openQuestions: requests.openQuestions ?? [],
      unsupportedPromises: requests.unsupportedPromises ?? [],
      feasibility: requests.feasibility ?? "supported",
      criteria,
    },
  };
}

function draftOutput(
  overrides: {
    metadata?: Record<string, unknown>;
    project?: Record<string, unknown>;
    models?: unknown[];
    sources?: unknown[];
    views?: unknown[];
  } = {},
) {
  return {
    metadata: {
      name: "Assistant synthétique",
      description: "Projet synthétique de recette locale",
      language: "fr",
      ...overrides.metadata,
    },
    project: {
      label: "Projet synthétique",
      mission: "inform",
      behaviorMode: "expert",
      collectionMode: "ai",
      systemPrompt: "Tu réponds uniquement à partir des informations synthétiques fournies.",
      simple: {
        role: "Assistant",
        objective: "Répondre aux questions synthétiques",
        language: { mode: "auto" },
        tone: "Neutre",
        guardrails: [],
        extraInstructions: "",
      },
      replyMaxTokens: 400,
      fallback: {
        enabled: true,
        intro: "Service momentanément indisponible.",
        questions: [],
        showCollectionForm: false,
      },
      privacy: null,
      templateParams: {},
      ...overrides.project,
    },
    models: overrides.models ?? [
      {
        key: "connaissances",
        label: "Connaissances synthétiques",
        description: "Articles synthétiques de démonstration",
        intent: "Répondre à partir des connaissances",
        fields: [
          { name: "titre", label: "Titre", type: "text", required: true },
          { name: "contenu", label: "Contenu", type: "textarea", required: true },
        ],
        statuses: [],
        renderTemplate: "# {{titre}}\n{{contenu}}",
        instructions: "Utiliser uniquement les contenus synthétiques.",
        ownershipPolicy: "shared",
        role: null,
        retrieval: {
          mode: "search_v2",
          indexFields: [{ name: "titre" }, { name: "contenu" }],
          maxCandidates: 40,
          maxResults: 5,
          plannerMaxTokens: 4096,
          plannerTimeoutMs: 20000,
        },
      },
    ],
    sources: overrides.sources ?? [
      {
        modelKey: "connaissances",
        enabled: true,
        mode: "all",
        fieldUsage: { titre: "context_and_source", contenu: "context_and_source" },
      },
    ],
    views: overrides.views ?? [],
  };
}

async function frame(
  fixture: Fixture,
  output: unknown,
  request = "Demande synthétique de cadrage",
): Promise<void> {
  requests = [];
  handler = respond(output, 100, 60, 40);
  const result = await frameProjectBrief(pgProjectFramingDependencies(runtime), fixture.actor, {
    sessionId: fixture.sessionId,
    request,
    target: fixture.target,
  });
  expect(result.replayed).toBe(false);
  requests = [];
}

function generationInput(fixture: Fixture, key: string, extra: Record<string, unknown> = {}) {
  return {
    sessionId: fixture.sessionId,
    selectedTemplate: {
      publisherId: "onirtech",
      key,
      version: "1.0.0",
      confirmed: true,
    },
    confirmations: { answers: [], assumptions: [] },
    ...extra,
  };
}

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05_D3_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05_d3_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw new Error("Base locale jetable onir_ui05_d3_test et ONIR_UI05_D3_ALLOW_RESET=1 requise");
});

describe("UI05-D3 — génération de ProjectSpec v1", () => {
  it("compose un assistant interne valide, comptabilisé, résolu séparément et sans création métier", async () => {
    const role = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname='onir_app'",
    );
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    const fixture = await makeFixture();
    await seedTemplate({
      org: fixture.org,
      key: "assistant-interne",
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge", "theme"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(fixture, framingOutput());
    const before = await owner.query<Record<string, number>>(
      `SELECT
        (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) links,
        (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) models,
        (SELECT count(*)::int FROM fiches WHERE organization_id=$1) records,
        (SELECT count(*)::int FROM business_views WHERE organization_id=$1) views,
        (SELECT count(*)::int FROM organization_visual_templates WHERE organization_id=$1) assignments,
        (SELECT count(*)::int FROM template_business_view_bindings WHERE organization_id=$1) bindings`,
      [fixture.org],
    );
    requests = [];
    handler = respond(draftOutput(), 120, 80, 40);
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "assistant-interne", { framingRequestHash: undefined }),
    );
    expect(result.status).toBe("spec_valid");
    expect(result.specValid).toBe(true);
    expect(result.resolved).toBe(false);
    expect(result.readyToProvision).toBe(false);
    expect(result.bundle).not.toBeNull();
    const parsed = parseProjectBundle(JSON.stringify(result.bundle));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    expect(parsed.bundle.spec.dependencies.templates[0]).toMatchObject({
      publisherId: "onirtech",
      key: "assistant-interne",
      version: "1.0.0",
    });
    expect(parsed.bundle.spec.project.channels.page).toMatchObject({
      enabled: true,
      identificationMode: "internal",
    });
    expect(parsed.bundle.spec.project.activationRequested).toBe(false);
    expect(parsed.bundle.spec.dependencies.models).toHaveLength(1);
    expect(parsed.bundle.spec.dependencies.modelVersions[0]?.retrievalState).toBe("declared");
    expect(parsed.bundle.spec.dependencies.modelVersions[0]?.definition.retrieval).toMatchObject({
      mode: "search_v2",
      indexFields: [{ name: "titre" }, { name: "contenu" }],
    });
    expect(parsed.bundle.spec.project.channels.page.params).toMatchObject({
      title: "Bienvenue",
    });
    expect(
      parsed.bundle.spec.project.config.informationSources.dataSources.models.connaissances,
    ).toMatchObject({ enabled: true, mode: "all" });
    expect(result.ai).toMatchObject({
      usageQuality: "measured",
      totalTokens: 120,
      unknownAttempts: 0,
      attemptCount: 1,
    });
    expect(result.coverage.complete).toBe(true);
    expect(result.coverage.blocking).toEqual([]);
    expect(result.coverage.capabilities).toEqual([
      { capability: "assistant", covered: true, reason: null },
      { capability: "knowledge", covered: true, reason: null },
    ]);
    expect(requests).toHaveLength(1);
    const after = await owner.query<Record<string, number>>(
      `SELECT
        (SELECT count(*)::int FROM chat_links WHERE organization_id=$1) links,
        (SELECT count(*)::int FROM fiche_collectes WHERE organization_id=$1) models,
        (SELECT count(*)::int FROM fiches WHERE organization_id=$1) records,
        (SELECT count(*)::int FROM business_views WHERE organization_id=$1) views,
        (SELECT count(*)::int FROM organization_visual_templates WHERE organization_id=$1) assignments,
        (SELECT count(*)::int FROM template_business_view_bindings WHERE organization_id=$1) bindings`,
      [fixture.org],
    );
    expect(after).toEqual(before);
    const replay = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "assistant-interne"),
    );
    expect(replay.replayed).toBe(true);
    expect(replay.bundle).toEqual(result.bundle);
    expect(requests).toHaveLength(1);
  });

  it("compose un assistant public et un site dynamique avec vue DSL, attachement et binding validés", async () => {
    const publicFixture = await makeFixture();
    await seedTemplate({
      key: "assistant-public",
      org: publicFixture.org,
      assignedTo: publicFixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      publicFixture,
      framingOutput({
        name: "Assistant public",
        criteria: { identificationMode: "anonymous" },
        capabilities: ["assistant", "public_chat"],
      }),
    );
    handler = respond(draftOutput(), 90, 50, 40);
    const publicResult = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      publicFixture.actor,
      generationInput(publicFixture, "assistant-public"),
    );
    expect(publicResult.status).toBe("spec_valid");
    expect(parseProjectBundle(JSON.stringify(publicResult.bundle)).ok).toBe(true);
    expect(
      (
        publicResult.bundle as {
          spec: { project: { channels: { page: { identificationMode: string } } } };
        }
      ).spec.project.channels.page.identificationMode,
    ).toBe("anonymous");

    const siteFixture = await makeFixture();
    await seedTemplate({
      key: "site-dynamique",
      org: siteFixture.org,
      assignedTo: siteFixture.org,
      extra: {
        capabilities: ["messages", "theme", "modelForm", "data"],
        identificationModes: ["anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["website"] },
      },
    });
    await frame(
      siteFixture,
      framingOutput({
        name: "Site dynamique",
        orientation: "website",
        orientations: ["website"],
        capabilities: ["website", "data_collection"],
        criteria: {
          identificationMode: "anonymous",
          requiredCapabilities: ["messages", "modelForm", "data"],
          requiredContracts: [{ key: "sales", version: 1, provider: "business_view" }],
        },
      }),
    );
    const viewDraft = {
      key: "ventes",
      title: "Ventes synthétiques",
      question: "Combien de produits synthétiques ?",
      modelKey: "produits",
      parameterContractVersion: 1,
      plan: {
        dslVersion: 1,
        kind: "plan",
        plan: {
          source: { modelId: "model:produits" },
          metrics: [{ alias: "total", op: "count" }],
        },
        testVariables: {},
      },
      visualization: { version: 1, kind: "metric", value: "total" },
      binding: {
        contractKey: "sales",
        surface: "page",
        attachment: {
          enabled: true,
          surfaces: ["page"],
          parameterBindings: [],
          runtimeDefaults: {},
          exposedColumns: ["total"],
          cacheTtlSeconds: 30,
        },
      },
    };
    handler = respond(
      {
        metadata: {
          name: "Site synthétique",
          description: "Site dynamique synthétique",
          language: "fr",
        },
        project: {
          label: "Site synthétique",
          mission: "hybrid",
          behaviorMode: "expert",
          collectionMode: "ai",
          systemPrompt: "Réponds uniquement avec les données synthétiques fournies.",
          simple: {
            role: "Conseiller",
            objective: "Présenter les produits synthétiques",
            language: { mode: "auto" },
            tone: "Neutre",
            guardrails: [],
            extraInstructions: "",
          },
          replyMaxTokens: 300,
          fallback: {
            enabled: true,
            intro: "Indisponible",
            questions: [],
            showCollectionForm: true,
          },
          privacy: null,
          templateParams: {},
        },
        models: [
          {
            key: "produits",
            label: "Produits synthétiques",
            description: "Catalogue de démonstration",
            intent: "Présenter les produits",
            fields: [
              { name: "nom", label: "Nom", type: "text", required: true },
              { name: "prix", label: "Prix", type: "number", required: true },
            ],
            statuses: [],
            renderTemplate: "# {{nom}} — {{prix}}",
            instructions: "Données synthétiques uniquement.",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "nom" }, { name: "prix" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
        sources: [
          {
            modelKey: "produits",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source", prix: "context" },
          },
        ],
        views: [viewDraft],
      },
      140,
      90,
      50,
    );
    const siteResult = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      siteFixture.actor,
      generationInput(siteFixture, "site-dynamique"),
    );
    expect(siteResult.status, JSON.stringify(siteResult.diagnostics)).toBe("spec_valid");
    const siteParsed = parseProjectBundle(JSON.stringify(siteResult.bundle));
    expect(siteParsed.ok).toBe(true);
    if (!siteParsed.ok) throw new Error(JSON.stringify(siteParsed.issues));
    const spec = siteParsed.bundle.spec;
    expect(spec.businessViews).toHaveLength(1);
    expect(spec.businessViews[0]?.scope).toEqual([
      { modelRef: "produits", modelVersionRef: "produits-v1" },
    ]);
    expect(spec.businessViews[0]?.plan.plan.source.modelId).toBe("model:produits");
    expect(spec.attachments).toHaveLength(1);
    expect(spec.bindings).toEqual([
      {
        surface: "page",
        templateRef: "template-main",
        contractKey: "sales",
        mode: "business_view",
        attachmentRef: "attachment-1",
      },
    ]);
    expect(spec.attachments[0]).toMatchObject({
      ref: "attachment-1",
      kind: "declared",
      viewRef: "view-1",
      exposedColumns: ["total"],
    });
    expect(siteResult).toMatchObject({
      resolved: false,
      readyToProvision: false,
      specValid: true,
    });
    expect(siteResult.resolutionStatus).not.toBeNull();
    expect(Array.isArray(siteResult.diagnostics)).toBe(true);
  });

  it("compose un suivi d'activité avec vue métier DSL et projet hybride représentable", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "monitoring-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "data", "theme"],
        identificationModes: ["internal"],
        recommendation: {
          scope: "specialized",
          orientations: ["business-monitoring"],
          useCases: ["Suivi de l'activité commerciale"],
          keywords: ["ventes", "activité"],
        },
      },
    });
    await frame(
      fixture,
      framingOutput({
        name: "Suivi activité",
        orientation: "business-monitoring",
        orientations: ["business-monitoring", "assistant"],
        capabilities: ["business_views", "activity_monitoring"],
        criteria: {
          surface: "page",
          identificationMode: "internal",
          requiredCapabilities: ["messages", "data"],
          requiredContracts: [{ key: "sales", version: 1, provider: "business_view" }],
        },
      }),
    );
    handler = respond(
      draftOutput({
        project: {
          label: "Suivi activité synthétique",
          mission: "hybrid",
          systemPrompt: "Réponds aux questions de suivi sur les données synthétiques.",
        },
        models: [
          {
            key: "ventes",
            label: "Ventes synthétiques",
            description: "Ventes fictives",
            intent: "Suivre le montant des ventes",
            fields: [
              { name: "libelle", label: "Libellé", type: "text", required: true },
              { name: "montant", label: "Montant", type: "number", required: true },
            ],
            statuses: [],
            renderTemplate: "{{libelle}} : {{montant}}",
            instructions: "Données synthétiques uniquement.",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "libelle" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
        sources: [
          {
            modelKey: "ventes",
            enabled: true,
            mode: "all",
            fieldUsage: { libelle: "context_and_source", montant: "context" },
          },
        ],
        views: [
          {
            key: "total-ventes",
            title: "Total des ventes",
            question: "Quel est le montant total des ventes ?",
            modelKey: "ventes",
            parameterContractVersion: 1,
            plan: {
              dslVersion: 1,
              kind: "plan",
              plan: {
                source: { modelId: "model:ventes" },
                metrics: [
                  {
                    alias: "total",
                    op: "sum",
                    arg: { kind: "field", field: "montant" },
                  },
                ],
              },
              testVariables: {},
            },
            visualization: { version: 1, kind: "metric", value: "total" },
            binding: {
              contractKey: "sales",
              surface: "page",
              attachment: {
                enabled: true,
                surfaces: ["page"],
                parameterBindings: [],
                runtimeDefaults: {},
                exposedColumns: ["total"],
                cacheTtlSeconds: 30,
              },
            },
          },
        ],
      }),
      130,
      80,
      50,
    );
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "monitoring-d3"),
    );
    expect(result.status, JSON.stringify(result.diagnostics)).toBe("spec_valid");
    const parsed = parseProjectBundle(JSON.stringify(result.bundle));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    expect(parsed.bundle.spec.project.orientation).toBe("business-monitoring");
    expect(parsed.bundle.spec.businessViews[0]?.plan.plan.metrics?.[0]).toMatchObject({
      alias: "total",
      op: "sum",
    });
    expect(parsed.bundle.spec.bindings[0]).toMatchObject({
      contractKey: "sales",
      mode: "business_view",
    });
    expect(parsed.bundle.spec.project.config.mission).toBe("hybrid");
    expect(result.resolved).toBe(false);
  });

  it("registered/owner conservent profil partagé, approbation, 2FA et confidentialité après confirmations explicites", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "registered-owner-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme"],
        identificationModes: ["registered"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      fixture,
      framingOutput({
        name: "Assistant inscrit",
        criteria: { surface: "page", identificationMode: "registered" },
        capabilities: ["assistant", "registered_users"],
        assumptions: ["Les utilisateurs sont authentifiés par compte inscrit."],
        openQuestions: [
          {
            id: "q1",
            question: "Faut-il une approbation et une 2FA pour les comptes ?",
            affects: "security",
            why: "Ces choix modifient la politique d'accès.",
          },
        ],
      }),
    );
    const incomplete = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "registered-owner-d3"),
    );
    expect(incomplete.status).toBe("blocked");
    expect(incomplete.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        "framing_answer_required",
        "framing_assumption_required",
        "framing_security_decision_required",
      ]),
    );
    expect(requests).toHaveLength(0);

    handler = respond(
      draftOutput({
        project: {
          label: "Espace inscrit synthétique",
          privacy: {
            titre: "Confidentialité synthétique",
            texte: "Politique de confidentialité synthétique de démonstration.",
            lien: "/confidentialite",
          },
        },
        models: [
          {
            key: "profil-client",
            label: "Profil client",
            description: "Schéma de profil synthétique",
            intent: "Profil du compte inscrit",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
            ownershipPolicy: "shared",
            role: "profile",
          },
          {
            key: "reservations-owner",
            label: "Réservations privées",
            description: "Données privées owner synthétiques",
            intent: "Collecter des demandes privées",
            fields: [
              { name: "nom", label: "Nom", type: "text", required: true },
              { name: "date", label: "Date", type: "date", required: false },
            ],
            statuses: [],
            renderTemplate: "{{nom}} {{date}}",
            instructions: "Ne jamais publier ces données.",
            ownershipPolicy: "owner",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "nom" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
        sources: [
          {
            modelKey: "reservations-owner",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context", date: "excluded" },
          },
        ],
      }),
      110,
      70,
      40,
    );
    const complete = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "registered-owner-d3", {
        confirmations: {
          answers: [
            { questionId: "q1", answer: "Oui, approbation et 2FA obligatoires", confirmed: true },
          ],
          assumptions: [
            {
              text: "Les utilisateurs sont authentifiés par compte inscrit.",
              decision: "accepted",
              confirmed: true,
            },
          ],
          security: { approvalRequired: true, twoFactorRequired: true },
          decisions: {
            surface: "page",
            identificationMode: "registered",
            ownershipPolicy: "owner",
            profileModelKey: "profil-client",
          },
        },
      }),
    );
    expect(complete.status).toBe("spec_valid");
    const parsed = parseProjectBundle(JSON.stringify(complete.bundle));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    const spec = parsed.bundle.spec;
    expect(spec.project.registration).toEqual({
      kind: "explicit",
      approvalRequired: true,
      twoFactorRequired: true,
      profileModelRef: "profil-client",
    });
    expect(spec.project.channels.page).toMatchObject({
      enabled: true,
      identificationMode: "registered",
      privacyRef: "privacy-main",
    });
    const owner = spec.dependencies.models.find((model) => model.ref === "reservations-owner");
    const profile = spec.dependencies.models.find((model) => model.ref === "profil-client");
    expect(owner?.ownershipPolicy).toBe("owner");
    expect(profile?.ownershipPolicy).toBe("shared");
    expect(profile?.defaultScope).toEqual({ mode: "none" });
    expect(spec.dependencies.privacyPolicies).toEqual([
      {
        ref: "privacy-main",
        titre: "Confidentialité synthétique",
        texte: "Politique de confidentialité synthétique de démonstration.",
        lien: "/confidentialite",
        actif: true,
      },
    ]);
    expect(spec.records).toEqual([]);
    expect(spec.dependencies.secrets).toEqual([]);
    expect(spec.webhooks).toEqual([]);
    expect(complete.coverage.complete).toBe(true);
    expect(complete.coverage.decisions.every((decision) => decision.consistent)).toBe(true);
  });

  it("refuse template inconnu, incompatible/désactivé ou sans droit d'installation, et permissions insuffisantes", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "valid-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(fixture, framingOutput());
    const unknown = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "template-inconnu"),
    );
    expect(unknown.status).toBe("blocked");
    expect(unknown.diagnostics.map((d) => d.code)).toContain("selected_template_unknown");
    expect(requests).toHaveLength(0);

    const disabledFixture = await makeFixture();
    await seedTemplate({
      key: "disabled-d3",
      org: disabledFixture.org,
      assignedTo: disabledFixture.org,
      versionDisabled: true,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(disabledFixture, framingOutput());
    const disabled = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      disabledFixture.actor,
      generationInput(disabledFixture, "disabled-d3"),
    );
    expect(disabled.status).toBe("blocked");
    expect(disabled.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        "selected_template_incompatible",
        "selected_template_version_disabled",
      ]),
    );
    expect(requests).toHaveLength(0);

    const noInstall = await makeFixture("marketeur");
    await seedTemplate({
      key: "available-no-install-d3",
      org: noInstall.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(noInstall, framingOutput());
    const denied = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      noInstall.actor,
      generationInput(noInstall, "available-no-install-d3"),
    );
    expect(denied.status).toBe("blocked");
    expect(denied.diagnostics.map((d) => d.code)).toContain(
      "selected_template_installation_permission_required",
    );
    expect(requests).toHaveLength(0);

    const reader = await makeFixture("lecteur");
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        reader.actor,
        generationInput(reader, "valid-d3"),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(requests).toHaveLength(0);
  });

  it("refuse cadrage absent/refusé, DSL invalide, références inventées et isolation tenant", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "injection-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const noFraming = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "injection-d3"),
    );
    expect(noFraming.status).toBe("blocked");
    expect(noFraming.diagnostics.map((d) => d.code)).toContain("framing_not_found");

    await frame(fixture, framingOutput());
    // Référence modèle inventée / DSL invalide : sortie IA rejetée, aucun ProjectSpec.
    requests = [];
    handler = respond(
      draftOutput({
        views: [
          {
            key: "inventee",
            title: "Vue inventée",
            question: "Question inventée ?",
            modelKey: "connaissances",
            plan: {
              dslVersion: 1,
              kind: "plan",
              plan: { source: { modelId: "model:invente" } },
              testVariables: {},
            },
          },
        ],
      }),
    );
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        fixture.actor,
        generationInput(fixture, "injection-d3"),
      ),
    ).rejects.toBeInstanceOf(BadGatewayError);
    expect(requests).toHaveLength(1);
    const failedGeneration = (
      await owner.query<{ state: string; result: unknown; failure_code: string | null }>(
        "SELECT state, result, failure_code FROM project_spec_generations WHERE organization_id=$1",
        [fixture.org],
      )
    ).rows[0]!;
    expect(failedGeneration).toEqual({
      state: "failed",
      result: null,
      failure_code: "invalid_generation",
    });

    // Isolation : le template privé d'une autre organisation est inconnu et
    // le cadrage d'une autre organisation/session est introuvable.
    const other = await makeFixture();
    await seedTemplate({
      key: "private-other-d3",
      org: other.org,
      ownerOrganizationId: other.org,
      assignedTo: other.org,
      withPackage: false,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
      },
    });
    const isolated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      { ...generationInput(fixture, "private-other-d3"), sessionId: fixture.sessionId },
    );
    expect(isolated.status).toBe("blocked");
    expect(isolated.diagnostics.map((d) => d.code)).toContain("selected_template_unknown");
    const wrongSession = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        ...generationInput(fixture, "injection-d3"),
        sessionId: randomUUID(),
      },
    );
    expect(wrongSession.status).toBe("blocked");
    expect(wrongSession.diagnostics.map((d) => d.code)).toContain("framing_not_found");

    // DSL malforme (métrique invalide) : parseProjectBundle refuse, aucun spec.
    const badDsl = await makeFixture();
    await seedTemplate({
      key: "bad-dsl-d3",
      org: badDsl.org,
      assignedTo: badDsl.org,
      extra: {
        capabilities: ["messages", "data"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(badDsl, framingOutput());
    requests = [];
    handler = respond(
      draftOutput({
        views: [
          {
            key: "bad",
            title: "Vue invalide",
            question: "Question invalide ?",
            modelKey: "connaissances",
            plan: {
              dslVersion: 1,
              kind: "plan",
              plan: {
                source: { modelId: "model:connaissances" },
                metrics: [{ alias: "total", op: "op_invalide" }],
              },
              testVariables: {},
            },
          },
        ],
      }),
    );
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        badDsl.actor,
        generationInput(badDsl, "bad-dsl-d3"),
      ),
    ).rejects.toBeInstanceOf(BadGatewayError);
    expect(requests).toHaveLength(1);
  });

  it("concurrence, reprise, perte de réponse et consommation cumulée des tentatives", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "concurrent-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(fixture, framingOutput());
    const baselineBudget = Number(
      (
        await owner.query<{ tokens_used: string }>(
          "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
          [fixture.org],
        )
      ).rows[0]!.tokens_used,
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let specCalls = 0;
    handler = (_body, res) => {
      specCalls += 1;
      void gate.then(() =>
        json(res, 200, {
          choices: [{ message: { content: JSON.stringify(draftOutput()) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 80, completion_tokens: 50, total_tokens: 130 },
        }),
      );
    };
    const deps = pgProjectSpecGenerationDependencies(runtime);
    const input = generationInput(fixture, "concurrent-d3");
    const firstPromise = generateProjectSpec(deps, fixture.actor, input);
    const secondPromise = generateProjectSpec(deps, fixture.actor, input);
    for (let i = 0; i < 50 && specCalls === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(specCalls).toBe(1);
    release();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(specCalls).toBe(1);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(second.bundle).toEqual(first.bundle);
    expect(second.specHash).toBe(first.specHash);
    const budgetAfter = Number(
      (
        await owner.query<{ tokens_used: string }>(
          "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
          [fixture.org],
        )
      ).rows[0]!.tokens_used,
    );
    expect(budgetAfter - baselineBudget).toBe(130);
    const generation = (
      await owner.query<{ state: string; attempts_used: number; attempt_ids: string[] }>(
        "SELECT state, attempts_used, attempt_ids FROM project_spec_generations WHERE organization_id=$1",
        [fixture.org],
      )
    ).rows[0]!;
    expect(generation.state).toBe("completed");
    expect(generation.attempts_used).toBe(1);
    const specEvent = (
      await owner.query<{ attempt_id: string }>(
        "SELECT attempt_id FROM ai_usage_events WHERE organization_id=$1 AND phase='project_creation.spec'",
        [fixture.org],
      )
    ).rows[0]!;
    expect(generation.attempt_ids).toEqual([specEvent.attempt_id]);
    const replay = await generateProjectSpec(deps, fixture.actor, input);
    expect(replay.replayed).toBe(true);
    expect(replay.bundle).toEqual(first.bundle);
    expect(specCalls).toBe(1);
    // Réservation interrompue (reserved sans résultat) : aucun nouvel appel IA.
    await owner.query(
      `UPDATE project_spec_generations SET state='reserved', result=NULL
        WHERE organization_id=$1`,
      [fixture.org],
    );
    const budgetBeforeInterruption = Number(
      (
        await owner.query<{ tokens_used: string }>(
          "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
          [fixture.org],
        )
      ).rows[0]!.tokens_used,
    );
    await expect(
      generateProjectSpec(deps, fixture.actor, { ...input, waitTimeoutMs: 100 }),
    ).rejects.toBeInstanceOf(BadGatewayError);
    expect(specCalls).toBe(1);
    expect(
      Number(
        (
          await owner.query<{ tokens_used: string }>(
            "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
            [fixture.org],
          )
        ).rows[0]!.tokens_used,
      ),
    ).toBe(budgetBeforeInterruption);

    // Retry borné : premier brouillon invalide consommé 40, second valide 60,
    // total cumulé 100 (et non 60), deux tentatives distinctes comptabilisées.
    const retryFixture = await makeFixture();
    await seedTemplate({
      key: "retry-d3",
      org: retryFixture.org,
      assignedTo: retryFixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(retryFixture, framingOutput());
    const retryBaseline = Number(
      (
        await owner.query<{ tokens_used: string }>(
          "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
          [retryFixture.org],
        )
      ).rows[0]!.tokens_used,
    );
    requests = [];
    let retryCall = 0;
    handler = (_body, res) => {
      retryCall += 1;
      if (retryCall === 1)
        json(res, 200, {
          choices: [{ message: { content: "pas un json de generation" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
        });
      else
        json(res, 200, {
          choices: [{ message: { content: JSON.stringify(draftOutput()) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 30, completion_tokens: 30, total_tokens: 60 },
        });
    };
    const retried = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      retryFixture.actor,
      { ...generationInput(retryFixture, "retry-d3"), maxAttempts: 2 },
    );
    expect(retried.status).toBe("spec_valid");
    expect(retried.ai).toMatchObject({
      totalTokens: 100,
      unknownAttempts: 0,
      attemptCount: 2,
    });
    expect(retried.ai?.attempts).toHaveLength(2);
    const retryBudget = Number(
      (
        await owner.query<{ tokens_used: string }>(
          "SELECT tokens_used::text FROM organization_ai_budgets WHERE organization_id=$1",
          [retryFixture.org],
        )
      ).rows[0]!.tokens_used,
    );
    expect(retryBudget - retryBaseline).toBe(100);
    expect(requests).toHaveLength(2);

    // Perte de réponse du COMMIT de persistance : canonical récupéré, aucun doublon.
    const lossFixture = await makeFixture();
    await seedTemplate({
      key: "loss-d3",
      org: lossFixture.org,
      assignedTo: lossFixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(lossFixture, framingOutput());
    const realDeps = pgProjectSpecGenerationDependencies(runtime);
    let loseComplete = true;
    const lossyDeps = {
      ...realDeps,
      store: {
        ...realDeps.store,
        async complete(
          key: Parameters<typeof realDeps.store.complete>[0],
          result: Parameters<typeof realDeps.store.complete>[1],
        ) {
          if (loseComplete) {
            loseComplete = false;
            await realDeps.store.complete(key, result);
            throw new Error("réponse COMMIT perdue");
          }
          return realDeps.store.complete(key, result);
        },
      },
    };
    requests = [];
    handler = respond(draftOutput(), 70, 40, 30);
    const recovered = await generateProjectSpec(
      lossyDeps,
      lossFixture.actor,
      generationInput(lossFixture, "loss-d3"),
    );
    expect(recovered.status).toBe("spec_valid");
    expect(recovered.replayed).toBe(false);
    expect(requests).toHaveLength(1);
    const lossReplay = await generateProjectSpec(
      realDeps,
      lossFixture.actor,
      generationInput(lossFixture, "loss-d3"),
    );
    expect(lossReplay.replayed).toBe(true);
    expect(lossReplay.bundle).toEqual(recovered.bundle);
    expect(requests).toHaveLength(1);
  });

  it("structure les décisions d'accès/canal/identification/propriété et bloque contradictions/rétrogradations", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "decision-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme"],
        identificationModes: ["anonyme", "anonymous", "contact", "registered"].filter(
          (m) => m === "anonymous",
        ),
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await seedTemplate({
      key: "decision-registered-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme"],
        identificationModes: ["anonymous", "contact", "registered"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      fixture,
      framingOutput({
        criteria: { identificationMode: "registered", requiredCapabilities: ["messages"] },
        capabilities: ["assistant", "registered_users"],
        openQuestions: [
          {
            id: "q1",
            question: "Quel mode d'identification pour les utilisateurs ?",
            affects: "security",
            why: "L'identification change les accès et le profil.",
          },
        ],
      }),
    );
    // Réponse modifiant l'identification sans décision structurée : recadrage requis, aucun appel IA.
    const unstructured = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "decision-registered-d3", {
        confirmations: {
          answers: [
            {
              questionId: "q1",
              answer: "Les utilisateurs doivent rester anonymes.",
              confirmed: true,
            },
          ],
          assumptions: [],
          security: { approvalRequired: true, twoFactorRequired: true },
        },
      }),
    );
    expect(unstructured.status).toBe("blocked");
    expect(unstructured.diagnostics.map((d) => d.code)).toContain("structured_decision_required");
    expect(requests).toHaveLength(0);

    // Décision structurée contradictoire avec la réponse : refus, aucune rétrogradation silencieuse.
    const contradiction = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "decision-registered-d3", {
        confirmations: {
          answers: [
            {
              questionId: "q1",
              answer: "Les utilisateurs doivent rester anonymes.",
              confirmed: true,
            },
          ],
          assumptions: [],
          security: { approvalRequired: true, twoFactorRequired: true },
          decisions: { identificationMode: "registered" },
        },
      }),
    );
    expect(contradiction.status).toBe("blocked");
    expect(contradiction.diagnostics.map((d) => d.code)).toContain(
      "framing_decision_contradiction",
    );
    expect(requests).toHaveLength(0);

    // Décision structurée différente des critères de catalogue : recadrage requis.
    const changedAccess = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "decision-registered-d3", {
        confirmations: {
          answers: [
            {
              questionId: "q1",
              answer: "Les utilisateurs doivent rester anonymes.",
              confirmed: true,
            },
          ],
          assumptions: [],
          security: { approvalRequired: true, twoFactorRequired: true },
          decisions: { identificationMode: "anonymous" },
        },
      }),
    );
    expect(changedAccess.status).toBe("blocked");
    expect(changedAccess.diagnostics.map((d) => d.code)).toContain("reframing_required");
    expect(requests).toHaveLength(0);

    // Contradiction de propriété : décision shared alors que le brouillon owner
    // est conservé tel quel et bloqué (jamais de downgrade silencieux).
    const ownerFixture = await makeFixture();
    await seedTemplate({
      key: "owner-contradiction",
      org: ownerFixture.org,
      assignedTo: ownerFixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme"],
        identificationModes: ["registered"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      ownerFixture,
      framingOutput({
        criteria: { identificationMode: "registered", requiredCapabilities: ["messages"] },
        capabilities: ["assistant", "registered_users"],
      }),
    );
    handler = respond(
      draftOutput({
        project: { privacy: { titre: "Confidentialité", texte: "Texte synthétique.", lien: "" } },
        models: [
          {
            key: "profil-client",
            label: "Profil",
            description: "Profil synthétique",
            intent: "Profil",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
            ownershipPolicy: "shared",
            role: "profile",
          },
          {
            key: "donnees-privees",
            label: "Données privées",
            description: "Données privées synthétiques",
            intent: "Collecter en privé",
            fields: [{ name: "note", label: "Note", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{note}}",
            instructions: "",
            ownershipPolicy: "owner",
            role: null,
          },
        ],
        sources: [
          {
            modelKey: "donnees-privees",
            enabled: true,
            mode: "all",
            fieldUsage: { note: "context" },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const blockedOwner = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      ownerFixture.actor,
      generationInput(ownerFixture, "owner-contradiction", {
        confirmations: {
          answers: [],
          assumptions: [],
          security: { approvalRequired: true, twoFactorRequired: true },
          decisions: { ownershipPolicy: "shared", profileModelKey: "profil-client" },
        },
      }),
    );
    expect(blockedOwner.status).toBe("blocked");
    expect(blockedOwner.specValid).toBe(true);
    expect(blockedOwner.bundle).not.toBeNull();
    expect(blockedOwner.coverage.complete).toBe(false);
    expect(
      blockedOwner.coverage.blocking.some((gap) => gap.code === "decision_ownership_contradiction"),
    ).toBe(true);
    const ownerSpec = blockedOwner.bundle?.spec;
    expect(
      ownerSpec?.dependencies.models.find((m) => m.ref === "donnees-privees")?.ownershipPolicy,
    ).toBe("owner");
  });

  it("génère et qualifie un binding natif fiche_model de catalogue produits sans vue métier de contournement", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "catalogue-produits-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme", "data"],
        identificationModes: ["anonymous", "contact"],
        recommendation: {
          scope: "specialized",
          orientations: ["website"],
          useCases: ["Catalogue produits"],
          keywords: ["produits", "catalogue"],
        },
        data: {
          contracts: [
            {
              ...ficheContract(),
              description: "Catalogue produits synthétique",
            },
          ],
        },
      },
    });
    await frame(
      fixture,
      framingOutput({
        name: "Catalogue produits",
        orientation: "website",
        orientations: ["website"],
        capabilities: ["website", "data_collection"],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: ["messages", "modelForm", "data"],
          requiredContracts: [{ key: "products", version: 1, provider: "fiche_model" }],
        },
      }),
    );
    handler = respond(
      draftOutput({
        project: { label: "Catalogue produits synthétique", mission: "inform" },
        models: [
          {
            key: "produits",
            label: "Produits synthétiques",
            description: "Catalogue synthétique",
            intent: "Présenter les produits",
            fields: [
              { name: "nom", label: "Nom", type: "text", required: true },
              { name: "prix", label: "Prix", type: "number", required: true },
            ],
            statuses: [],
            renderTemplate: "# {{nom}} — {{prix}}",
            instructions: "Données synthétiques uniquement.",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "nom" }, { name: "prix" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
        sources: [
          {
            modelKey: "produits",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source", prix: "context" },
          },
        ],
        views: [],
      }),
      100,
      60,
      40,
    );
    // Ajoute ficheBindings au-dessus de la réponse standard (clé optionnelle).
    const baseHandler = handler;
    handler = (body, res, index) => {
      void baseHandler;
      json(res, 200, {
        choices: [
          {
            message: {
              content: JSON.stringify({
                ...draftOutput({
                  project: { label: "Catalogue produits synthétique", mission: "inform" },
                  models: [
                    {
                      key: "produits",
                      label: "Produits synthétiques",
                      description: "Catalogue synthétique",
                      intent: "Présenter les produits",
                      fields: [
                        { name: "nom", label: "Nom", type: "text", required: true },
                        { name: "prix", label: "Prix", type: "number", required: true },
                      ],
                      statuses: [],
                      renderTemplate: "# {{nom}} — {{prix}}",
                      instructions: "Données synthétiques uniquement.",
                      ownershipPolicy: "shared",
                      role: null,
                      retrieval: {
                        mode: "index",
                        indexFields: [{ name: "nom" }, { name: "prix" }],
                        maxCandidates: 40,
                        maxResults: 5,
                      },
                    },
                  ],
                  sources: [
                    {
                      modelKey: "produits",
                      enabled: true,
                      mode: "all",
                      fieldUsage: { nom: "context_and_source", prix: "context" },
                    },
                  ],
                  views: [],
                }),
                ficheBindings: [
                  {
                    contractKey: "products",
                    surface: "page",
                    modelKey: "produits",
                    mapping: {
                      collection: "items",
                      item: {
                        name: { kind: "field", field: "nom" },
                        price: { kind: "field", field: "prix" },
                      },
                    },
                    maxRows: 100,
                  },
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 60, completion_tokens: 40, total_tokens: 100 },
      });
    };
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "catalogue-produits-d3"),
    );
    expect(result.status, JSON.stringify(result.coverage)).toBe("spec_valid");
    expect(result.specValid).toBe(true);
    expect(result.bundle).not.toBeNull();
    const parsed = parseProjectBundle(JSON.stringify(result.bundle));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    expect(parsed.bundle.spec.businessViews).toEqual([]);
    expect(parsed.bundle.spec.attachments).toEqual([]);
    expect(parsed.bundle.spec.bindings).toEqual([
      {
        surface: "page",
        templateRef: "template-main",
        contractKey: "products",
        mode: "fiche_model",
        modelRef: "produits",
        modelVersionRef: "produits-v1",
        mapping: {
          collection: "items",
          item: {
            name: { kind: "field", field: "nom" },
            price: { kind: "field", field: "prix" },
          },
        },
        maxRows: 100,
      },
    ]);
    expect(result.coverage.complete).toBe(true);
    expect(result.coverage.mandatoryContracts).toEqual([
      { key: "products", version: 1, provider: "fiche_model", bound: true, via: "fiche-model-1" },
    ]);
    expect(
      result.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "binding_fiche_model_mapping_required" ||
          diagnostic.code === "binding_fiche_native_recompile_required",
      ),
    ).toBe(true);
    // Preuve rouge/verte : le template déclare un contrat obligatoire ; sans
    // binding fiche_model, la couverture est bloquante (aucune vue de contournement).
    const missingFixture = await makeFixture();
    await seedTemplate({
      key: "catalogue-sans-binding-d3",
      org: missingFixture.org,
      assignedTo: missingFixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme", "data"],
        identificationModes: ["anonymous", "contact"],
        data: { contracts: [{ ...ficheContract(), description: "Catalogue synthétique" }] },
      },
    });
    await frame(
      missingFixture,
      framingOutput({
        name: "Catalogue sans binding",
        orientation: "website",
        orientations: ["website"],
        capabilities: ["website", "data_collection"],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: ["messages", "modelForm", "data"],
          requiredContracts: [{ key: "products", version: 1, provider: "fiche_model" }],
        },
      }),
    );
    requests = [];
    handler = respond(draftOutput({ project: { mission: "inform" } }), 70, 40, 30);
    const missing = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      missingFixture.actor,
      generationInput(missingFixture, "catalogue-sans-binding-d3"),
    );
    expect(missing.status).toBe("blocked");
    expect(missing.specValid).toBe(true);
    expect(missing.coverage.complete).toBe(false);
    expect(missing.coverage.blocking.some((gap) => gap.code === "mandatory_contract_unbound")).toBe(
      true,
    );
  });

  it("signale toute capacité demandée non représentée comme couverture bloquante", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "coverage-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      fixture,
      framingOutput({
        capabilities: ["assistant", "knowledge", "webhooks"],
      }),
    );
    handler = respond(draftOutput(), 90, 50, 40);
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "coverage-d3"),
    );
    expect(result.status).toBe("blocked");
    expect(result.specValid).toBe(true);
    expect(result.bundle).not.toBeNull();
    expect(parseProjectBundle(JSON.stringify(result.bundle)).ok).toBe(true);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.capabilities).toEqual(
      expect.arrayContaining([
        { capability: "assistant", covered: true, reason: null },
        { capability: "knowledge", covered: true, reason: null },
        { capability: "webhooks", covered: false, reason: "capability_not_represented" },
      ]),
    );
    expect(result.coverage.blocking).toEqual(
      expect.arrayContaining([
        {
          code: "capability_not_covered",
          path: "/coverage/capabilities/webhooks",
          blocking: true,
        },
      ]),
    );
    expect(result.diagnostics.map((d) => d.code)).toContain("capability_not_covered");
  });
});
