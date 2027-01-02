import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import {
  BadGatewayError,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "@/application/errors";
import { frameProjectBrief } from "@/application/use-cases/project-bundle/frame-project-brief";
import { generateProjectSpec } from "@/application/use-cases/project-bundle/generate-project-spec";
import {
  answerProjectCreationQuestion,
  confirmProjectCreationRevision,
  selectProjectCreationOption,
} from "@/application/use-cases/project-bundle/project-creation-revisions";
import { readProjectCreationJournal } from "@/application/use-cases/project-creation/creation-journal-export";
import { parseCatalogCriteria } from "@/domain/project-template-catalog";
import { pgAiUsageRepository } from "@/infrastructure/db/ai-usage-repository";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { pgProjectSpecGenerationStore } from "@/infrastructure/db/project-spec-generation-store";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { pgProjectFramingDependencies } from "@/infrastructure/project-bundle/project-framing";
import { pgProjectSpecGenerationDependencies } from "@/infrastructure/project-bundle/project-spec-generation";
import { sealAiKey } from "@/lib/ai-crypto";
import { a2dmDraft, a2dmTemplateManifest } from "../helpers/project-a2dm";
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
    resourceIntents?: unknown[];
    decisions?: unknown[];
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
      resourceIntents: requests.resourceIntents ?? [
        { ref: "connaissances", kind: "model", label: "Connaissances" },
      ],
      decisions: requests.decisions ?? [
        { kind: "set_model_ownership", modelRef: "connaissances", ownershipPolicy: "shared" },
      ],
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

const confirmedRevisionBySession = new Map<string, string>();

async function frame(
  fixture: Fixture,
  output: unknown,
  request = "Demande synthétique de cadrage",
): Promise<void> {
  requests = [];
  handler = respond(output, 100, 60, 40);
  const deps = pgProjectFramingDependencies(runtime);
  const result = await frameProjectBrief(deps, fixture.actor, {
    sessionId: fixture.sessionId,
    request,
    target: fixture.target,
  });
  expect(result.replayed).toBe(false);
  const confirmed = await confirmProjectCreationRevision(deps, fixture.actor, {
    sessionId: fixture.sessionId,
    revisionId: result.revision.id,
    expectedRevision: result.revision.revisionNumber,
  });
  confirmedRevisionBySession.set(fixture.sessionId, confirmed.revision.id);
  requests = [];
}

function generationInput(fixture: Fixture, key: string, extra: Record<string, unknown> = {}) {
  const revisionId = confirmedRevisionBySession.get(fixture.sessionId);
  if (revisionId === undefined) throw new Error("Révision confirmée absente du helper de test");
  return {
    sessionId: fixture.sessionId,
    revisionId,
    selectedTemplate: {
      publisherId: "onirtech",
      key,
      version: "1.0.0",
      confirmed: true,
    },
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
  it("F1 — le contrat réellement envoyé au fournisseur est valide et la tentative unique est comptabilisée", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "contract-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "theme"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      fixture,
      framingOutput({
        capabilities: ["assistant"],
        resourceIntents: [
          { ref: "formations", kind: "model", label: "Formation" },
          { ref: "sessions", kind: "model", label: "Session" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    let extractedSystem = "";
    handler = (body, res) => {
      const messages = (body.messages ?? []) as { role?: string; content?: string }[];
      extractedSystem = messages
        .filter((message) => message.role === "system")
        .map((message) => String(message.content ?? ""))
        .join("\n");
      const jsonLine = extractedSystem.split("\n").find((line) => line.startsWith('{"metadata"'));
      if (!jsonLine) return json(res, 500, { error: "exemple absent du contrat" });
      return respond(JSON.parse(jsonLine) as unknown, 100, 60, 40)(body, res);
    };
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "contract-d3"),
    );
    expect(result.status).toBe("spec_valid");
    expect(result.ai).toMatchObject({
      usageQuality: "measured",
      totalTokens: 100,
      attemptCount: 1,
    });
    expect(requests).toHaveLength(1);
    const body = requests[0]!;
    expect(extractedSystem).toContain("isDefault");
    expect(extractedSystem).not.toContain('"statuses":[{"key":"kebab-case"');
    const jsonLine = extractedSystem.split("\n").find((line) => line.startsWith('{"metadata"'));
    const example = JSON.parse(jsonLine ?? "{}");
    // Le contrat extrait du corps HTTP réel passe le validateur natif.
    const { parseProjectSpecGenerationDraft } = await import(
      "@/domain/project-bundle/spec-generation"
    );
    expect(
      parseProjectSpecGenerationDraft(example, {
        surface: "page",
        templateContracts: [],
        templateParams: [],
        authorizedResourceRefs: [],
        resourceModels: [],
      }).ok,
    ).toBe(true);
    const usage = await owner.query<{ count: number; tokens: number }>(
      `SELECT count(*)::int AS count, coalesce(sum(total_tokens),0)::int AS tokens
         FROM ai_usage_events
        WHERE organization_id=$1 AND phase='project_creation.spec'`,
      [fixture.org],
    );
    expect(usage.rows[0]).toEqual({ count: 1, tokens: 100 });
    const generation = await owner.query<{
      state: string;
      attempts_used: number;
      attempt_ids: string[];
    }>(
      "SELECT state, attempts_used, attempt_ids FROM project_spec_generations WHERE organization_id=$1",
      [fixture.org],
    );
    expect(generation.rows[0]?.state).toBe("completed");
    expect(generation.rows[0]?.attempts_used).toBe(1);
    const attemptId = (
      await owner.query<{ attempt_id: string }>(
        "SELECT attempt_id FROM ai_usage_events WHERE organization_id=$1 AND phase='project_creation.spec'",
        [fixture.org],
      )
    ).rows[0]!.attempt_id;
    expect(generation.rows[0]?.attempt_ids).toEqual([attemptId]);
  });

  it("F4 — répare uniquement statut puis galerie, et rejette une édition hors périmètre", async () => {
    const galleryContract = {
      key: "gallery",
      label: "Galerie",
      version: 1,
      provider: "fiche_model",
      schema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { title: { type: "string" } },
              required: ["title"],
            },
          },
        },
        required: ["items"],
      },
    };
    const extra = {
      capabilities: ["messages", "theme", "data"],
      identificationModes: ["internal"],
      recommendation: { scope: "generalist", orientations: ["assistant"] },
      data: { contracts: [galleryContract] },
    };
    const fixture = await makeFixture();
    await seedTemplate({
      key: "repair-targeted-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra,
    });
    await frame(
      fixture,
      framingOutput({
        capabilities: ["assistant"],
        resourceIntents: [{ ref: "formations", kind: "model", label: "Formation" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
        ],
      }),
    );
    const build = (opts: { statusDefault: boolean; binding: boolean }) => {
      const base = draftOutput({
        project: {
          channels: { page: { enabled: true, theme: { primary: "#123456" } } },
          fallback: {
            enabled: true,
            intro: "PRESENTATION-TEXTE-INTERDIT",
            questions: [],
            showCollectionForm: true,
          },
        },
        models: [
          {
            key: "formations",
            label: "Formation",
            description: "Catalogue synthétique",
            intent: "Présenter les formations",
            fields: [
              { name: "titre", label: "Titre", type: "text", required: true },
              { name: "resume", label: "Résumé", type: "textarea", required: false },
            ],
            statuses: [
              {
                key: "draft",
                label: "Brouillon",
                color: "#a0aec0",
                ...(opts.statusDefault ? { isDefault: true } : {}),
              },
              { key: "published", label: "Publié", color: "#2f855a" },
            ],
            renderTemplate: "{{titre}}",
            instructions: "Descriptions factuelles synthétiques.",
            ownershipPolicy: "shared",
            role: null,
          },
        ],
        sources: [
          {
            modelKey: "formations",
            enabled: true,
            mode: "all",
            fieldUsage: { titre: "context_and_source", resume: "context" },
          },
        ],
      });
      return {
        ...base,
        ficheBindings: opts.binding
          ? [
              {
                contractKey: "gallery",
                surface: "page",
                modelKey: "formations",
                mapping: {
                  collection: "items",
                  item: { title: { kind: "field", field: "titre" } },
                },
                conditions: [],
                maxRows: 100,
              },
            ]
          : [],
      };
    };
    const statusCommand = {
      kind: "replace_model_statuses",
      modelKey: "formations",
      statuses: [
        { key: "draft", label: "Brouillon", color: "#a0aec0", isDefault: true },
        { key: "published", label: "Publié", color: "#2f855a" },
      ],
    };
    const bindingCommand = {
      kind: "add_fiche_binding",
      binding: {
        contractKey: "gallery",
        surface: "page",
        modelKey: "formations",
        mapping: {
          collection: "items",
          item: { title: { kind: "field", field: "titre" } },
        },
        conditions: [],
        maxRows: 100,
      },
    };
    requests = [];
    let repairCalls = 0;
    handler = (_body, res, index) => {
      if (index === 1)
        return respond(build({ statusDefault: false, binding: false }), 80, 50, 30)(_body, res);
      repairCalls += 1;
      const messages = ((_body.messages ?? []) as { content?: string }[]).map((m) =>
        String(m.content ?? ""),
      );
      const text = messages.join("\n");
      expect(text).not.toContain("PRESENTATION-TEXTE-INTERDIT");
      expect(text).not.toContain("#123456");
      expect(text).not.toContain("formatsJson");
      if (repairCalls === 1) return respond(statusCommand, 40, 25, 15)(_body, res);
      return respond(bindingCommand, 40, 25, 15)(_body, res);
    };
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "repair-targeted-d3"),
    );
    expect(result.status, JSON.stringify(result.coverage)).toBe("spec_valid");
    expect(requests).toHaveLength(3);
    const spec = result.bundle?.spec;
    if (!spec) throw new Error("Bundle absent");
    expect((spec.project.channels.page as { theme?: { primary?: string } }).theme?.primary).toBe(
      "#123456",
    );
    expect((spec.project.config.fallback as { intro?: string }).intro).toBe(
      "PRESENTATION-TEXTE-INTERDIT",
    );
    expect(spec?.dependencies.models[0]?.definition.statuses).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "draft", isDefault: true })]),
    );
    expect(spec?.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ contractKey: "gallery", mode: "fiche_model" }),
      ]),
    );
    expect(spec?.dependencies.models[0]?.definition.fields).toHaveLength(2);

    // Édition inattendue : la réponse est comptabilisée, le brouillon reste intact.
    const rejectedFixture = await makeFixture();
    await seedTemplate({
      key: "repair-reject-d3",
      org: rejectedFixture.org,
      assignedTo: rejectedFixture.org,
      extra,
    });
    await frame(
      rejectedFixture,
      framingOutput({
        capabilities: ["assistant"],
        resourceIntents: [{ ref: "formations", kind: "model", label: "Formation" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = (_body, res, index) => {
      if (index === 1)
        return respond(build({ statusDefault: true, binding: false }), 80, 50, 30)(_body, res);
      return respond(
        {
          kind: "add_fiche_binding",
          binding: {
            contractKey: "gallery",
            surface: "page",
            modelKey: "formations",
            mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
          },
          access: { mode: "anonymous" },
        },
        40,
        25,
        15,
      )(_body, res);
    };
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        rejectedFixture.actor,
        generationInput(rejectedFixture, "repair-reject-d3"),
      ),
    ).rejects.toThrow("Correction ciblée refusée");
    expect(requests).toHaveLength(2);
    const rejectedState = await owner.query<{
      state: string;
      failure_code: string;
      working_state: {
        candidate?: { value?: { ficheBindings?: unknown[]; models?: { label?: string }[] } };
      };
    }>(
      "SELECT state, failure_code, working_state FROM project_spec_generations WHERE organization_id=$1 ORDER BY last_activity_at DESC LIMIT 1",
      [rejectedFixture.org],
    );
    expect(rejectedState.rows[0]?.state).toBe("failed");
    expect(rejectedState.rows[0]?.failure_code).toBe("repair_rejected");
    expect(rejectedState.rows[0]?.working_state?.candidate?.value?.ficheBindings).toEqual([]);
    expect(rejectedState.rows[0]?.working_state?.candidate?.value?.models?.[0]?.label).toBe(
      "Formation",
    );
    const rejectedUsage = await owner.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM ai_usage_events WHERE organization_id=$1 AND phase='project_creation.spec'",
      [rejectedFixture.org],
    );
    expect(rejectedUsage.rows[0]?.count).toBe(2);
  });

  it("ADR-0203 — reprend le même parcours après 16 compositions mesurées, sans remise à zéro", async () => {
    const f = await makeFixture();
    const key = "a2dm-reprise";
    await seedTemplate({
      key,
      org: f.org,
      assignedTo: f.org,
      extra: {
        capabilities: ["messages", "knowledge", "theme"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(f, framingOutput());
    const input = generationInput(f, key);
    const deps = pgProjectSpecGenerationDependencies(runtime);
    // Même volume A2DM, 16 tours courts pour franchir les deux anciens plafonds
    // sans fabriquer de lignes comptables ou modifier les clés d'essai.
    const totals = [
      16810, 19406, 16190, 20911, 20596, 16692, 18371, 17975, 18035, 15252, 15919, 18680, 15420,
      20064, 20976, 21212,
    ];
    for (const [index, total] of totals.entries()) {
      handler = (_body, res) =>
        json(res, 200, {
          choices: [{ message: { content: "{" }, finish_reason: "length" }],
          usage: { prompt_tokens: total - 10000, completion_tokens: 10000, total_tokens: total },
        });
      await expect(
        generateProjectSpec(deps, f.actor, {
          ...input,
          maxAttempts: 1,
          manualRetry: index > 0,
          repairRound: 900,
        }),
      ).rejects.toThrow("motif fournisseur : length");
    }
    const history = async () =>
      (
        await owner.query<{
          attempt_id: string;
          attempt_number: number;
          total_tokens: string;
        }>(
          `SELECT attempt_id,attempt_number,total_tokens FROM ai_usage_events
         WHERE organization_id=$1 AND session_id=$2 AND phase='project_creation.spec'
         ORDER BY attempt_number`,
          [f.org, f.sessionId],
        )
      ).rows;
    const before = await history();
    expect(before.map((r) => Number(r.total_tokens))).toEqual(totals);
    expect(before.reduce((sum, r) => sum + Number(r.total_tokens), 0)).toBe(292509);
    expect(requests).toHaveLength(16);
    // Un numéro local, même supérieur au tour en base, ne vaut pas consentement.
    await expect(
      generateProjectSpec(deps, f.actor, { ...input, repairRound: 999 }),
    ).rejects.toBeInstanceOf(BadGatewayError);
    expect(requests).toHaveLength(16);
    handler = respond(draftOutput(), 100, 60, 40);
    const resumed = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      f.actor,
      { ...input, manualRetry: true, repairRound: 999, maxAttempts: 8 },
    );
    expect(resumed.status).toBe("spec_valid");
    const again = await generateProjectSpec(deps, f.actor, input);
    expect(again.replayed).toBe(true);
    expect(again.generationHash).toBe(resumed.generationHash);
    expect(requests).toHaveLength(17);
    const after = await history();
    expect(after.slice(0, 16)).toEqual(before);
    expect(new Set(after.map((r) => r.attempt_id)).size).toBe(17);
    expect(after[16]?.attempt_number).toBe(17);
    expect(Number(after[16]?.total_tokens)).toBe(100);
    const row = await owner.query(
      "SELECT repair_round,attempts_used FROM project_spec_generations WHERE organization_id=$1 AND session_id=$2",
      [f.org, f.sessionId],
    );
    expect(row.rows).toEqual([{ repair_round: 16, attempts_used: 1 }]);
  });

  it("F7 — distingue longueur, troncature incertaine et validation valide au plafond", async () => {
    const templateExtra = {
      capabilities: ["messages", "knowledge", "theme"],
      identificationModes: ["internal"],
      recommendation: { scope: "generalist", orientations: ["assistant"] },
    };
    const setup = async () => {
      const fixture = await makeFixture();
      await seedTemplate({
        key: `limits-${randomUUID().slice(0, 8)}`,
        org: fixture.org,
        assignedTo: fixture.org,
        extra: templateExtra,
      });
      await frame(fixture, framingOutput());
      return fixture;
    };
    // Motif de longueur explicite : arrêt immédiat, aucune répétition intégrale.
    const lengthFixture = await setup();
    const templateKeyFor = async (fixture: Fixture) => {
      const row = await owner.query<{ key: string }>(
        "SELECT t.key FROM visual_templates t JOIN organization_visual_templates o ON o.template_id=t.id WHERE o.organization_id=$1 ORDER BY t.key LIMIT 1",
        [fixture.org],
      );
      return row.rows[0]!.key;
    };
    const lengthKey = await templateKeyFor(lengthFixture);
    requests = [];
    handler = (_body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            { message: { content: JSON.stringify(draftOutput()) }, finish_reason: "length" },
          ],
          usage: { prompt_tokens: 60, completion_tokens: 12000, total_tokens: 12060 },
        }),
      );
    };
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        lengthFixture.actor,
        generationInput(lengthFixture, lengthKey),
      ),
    ).rejects.toThrow("motif fournisseur : length");
    expect(requests).toHaveLength(1);
    const lengthRow = await owner.query<{ failure_code: string }>(
      "SELECT failure_code FROM project_spec_generations WHERE organization_id=$1 ORDER BY last_activity_at DESC LIMIT 1",
      [lengthFixture.org],
    );
    expect(lengthRow.rows[0]?.failure_code).toBe("generation_truncated");

    // Plafond sans motif + JSON invalide : troncature possible incertaine, 1 appel.
    const capFixture = await setup();
    const capKey = await templateKeyFor(capFixture);
    requests = [];
    handler = (_body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "pas un json" }, finish_reason: null }],
          usage: { prompt_tokens: 100, completion_tokens: 12000, total_tokens: 12100 },
        }),
      );
    };
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        capFixture.actor,
        generationInput(capFixture, capKey),
      ),
    ).rejects.toThrow("troncature possible");
    expect(requests).toHaveLength(1);
    const capRow = await owner.query<{ failure_code: string }>(
      "SELECT failure_code FROM project_spec_generations WHERE organization_id=$1 ORDER BY last_activity_at DESC LIMIT 1",
      [capFixture.org],
    );
    expect(capRow.rows[0]?.failure_code).toBe("generation_truncation_uncertain");

    // JSON valide au plafond avec fin normale : validation normale, un seul appel.
    const validFixture = await setup();
    const validKey = await templateKeyFor(validFixture);
    requests = [];
    handler = (_body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(draftOutput()) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 12000, total_tokens: 12100 },
        }),
      );
    };
    const validResult = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      validFixture.actor,
      generationInput(validFixture, validKey),
    );
    expect(validResult.status).toBe("spec_valid");
    expect(requests).toHaveLength(1);
    expect(validResult.ai).toMatchObject({ totalTokens: 12100, attemptCount: 1 });
  });

  it("F3 — le correcteur reçoit le candidat structuré complet au-delà de 12000 caractères", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "recovery-long-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "theme", "data"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
        data: {
          contracts: [
            {
              key: "gallery",
              label: "Galerie",
              version: 1,
              provider: "fiche_model",
              schema: {
                type: "object",
                properties: {
                  items: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { title: { type: "string" } },
                      required: ["title"],
                    },
                  },
                },
                required: ["items"],
              },
            },
          ],
        },
      },
    });
    await frame(
      fixture,
      framingOutput({
        capabilities: ["assistant"],
        resourceIntents: [{ ref: "formations", kind: "model", label: "Formation" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
        ],
      }),
    );
    const longFields = Array.from({ length: 5 }, (_, index) => ({
      name: `champ_${index}`,
      label: `Champ ${index}`,
      type: "text",
      required: false,
      example: index === 4 ? `GARDE-FIN-${"Z".repeat(3800)}` : `Texte ${index} ${"x".repeat(3800)}`,
    }));
    const buildDraft = (isDefault: boolean) => {
      const base = draftOutput({
        models: [
          {
            key: "formations",
            label: "Formation",
            description: "Catalogue synthétique",
            intent: "Présenter les formations",
            fields: [
              { name: "titre", label: "Titre", type: "text", required: true },
              ...longFields,
            ],
            statuses: [
              {
                key: "draft",
                label: "Brouillon",
                color: "#a0aec0",
                ...(isDefault ? { isDefault: true } : {}),
              },
              { key: "published", label: "Publié", color: "#2f855a" },
            ],
            renderTemplate: "{{titre}}",
            instructions: "Descriptions factuelles synthétiques.",
            ownershipPolicy: "shared",
            role: null,
          },
        ],
        sources: [
          {
            modelKey: "formations",
            enabled: true,
            mode: "all",
            fieldUsage: { titre: "context_and_source" },
          },
        ],
      });
      return {
        ...base,
        ficheBindings: [
          {
            contractKey: "gallery",
            surface: "page",
            modelKey: "formations",
            mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
            conditions: [],
            maxRows: 100,
          },
        ],
      };
    };
    const broken = buildDraft(false);
    expect(JSON.stringify(broken).length).toBeGreaterThan(12_000);
    const fixed = buildDraft(true);
    requests = [];
    handler = (_body, res, index) => respond(index === 1 ? broken : fixed, 90, 60, 30)(_body, res);
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "recovery-long-d3"),
    );
    expect(result.status).toBe("spec_valid");
    expect(requests).toHaveLength(2);
    const second = requests[1]! as { messages?: { content?: string }[] };
    const repairMessage = second.messages?.find((message) => {
      const content = String(message.content ?? "");
      return content.includes('"repair"') || content.includes('"repairTask"');
    });
    const payload = JSON.parse(String(repairMessage?.content ?? "{}")) as {
      repair?: {
        candidate?: {
          project?: { simple?: { guardrails?: string[] } };
          models?: unknown[];
          ficheBindings?: unknown[];
        };
      };
      repairTask?: {
        model?: { fields?: { example?: string }[] };
        diagnostic?: { path?: string; cause?: string };
      };
    };
    expect(payload.repairTask ?? payload.repair).toBeDefined();
    const payloadJson = JSON.stringify(payload);
    expect(payloadJson.length).toBeGreaterThan(12_000);
    expect(payloadJson).toContain("GARDE-FIN-");
    expect(payloadJson.indexOf("GARDE-FIN-")).toBeGreaterThan(12_000);
    if (payload.repair?.candidate !== undefined) {
      expect(payload.repair.candidate.models).toHaveLength(1);
      expect(payload.repair.candidate.ficheBindings).toHaveLength(1);
    } else {
      expect(payload.repairTask?.model?.fields?.at(-1)?.example).toContain("GARDE-FIN-");
    }
    const savedModel = result.bundle?.spec.dependencies.models[0];
    if (!savedModel) throw new Error("Modèle absent");
    const savedFields = (savedModel.definition as unknown as { fields: { example?: string }[] })
      .fields;
    expect(savedFields.at(-1)?.example).toContain("GARDE-FIN-");
  });

  it("F5 — conserve le meilleur candidat après échec et reprise concurrente", async () => {
    const templateExtra = {
      capabilities: ["messages", "modelForm", "theme", "data"],
      identificationModes: ["internal"],
      recommendation: { scope: "generalist", orientations: ["assistant"] },
      data: {
        contracts: [
          {
            key: "gallery",
            label: "Galerie",
            version: 1,
            provider: "fiche_model",
            schema: {
              type: "object",
              properties: {
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { title: { type: "string" } },
                    required: ["title"],
                  },
                },
              },
              required: ["items"],
            },
          },
        ],
      },
    };
    const fixture = await makeFixture();
    await seedTemplate({
      key: "recovery-five-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: templateExtra,
    });
    await frame(
      fixture,
      framingOutput({
        capabilities: ["assistant", "lead_capture"],
        resourceIntents: [
          { ref: "formations", kind: "model", label: "Formation" },
          { ref: "sessions", kind: "model", label: "Session" },
          { ref: "demandes", kind: "model", label: "Demande" },
          { ref: "equipe", kind: "model", label: "Équipe" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "equipe", ownershipPolicy: "shared" },
        ],
      }),
    );
    const model = (key: string, field: string, label: string) => ({
      key,
      label,
      description: `${label} synthétique`,
      intent: `Présenter ${label}`,
      fields: [{ name: field, label, type: "text", required: true }],
      statuses: [],
      renderTemplate: `{{${field}}}`,
      instructions: "Contenu synthétique.",
      ownershipPolicy: "shared",
      role: null,
    });
    const fourModels = (binding: boolean) => ({
      ...draftOutput({
        project: { mission: "hybrid", collectionModelKeys: ["demandes"] },
        models: [
          model("formations", "titre", "Formation"),
          model("sessions", "date_debut", "Session"),
          model("demandes", "nom", "Demande"),
          model("equipe", "role", "Équipe"),
        ],
        sources: [
          {
            modelKey: "formations",
            enabled: true,
            mode: "all",
            fieldUsage: { titre: "context_and_source" },
          },
        ],
      }),
      ficheBindings: binding
        ? [
            {
              contractKey: "gallery",
              surface: "page",
              modelKey: "formations",
              mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
              conditions: [],
              maxRows: 100,
            },
          ]
        : [],
    });
    const malformed = "pas un json de generation";
    requests = [];
    handler = (_body, res, index) => {
      if (index === 1) return respond(fourModels(false), 80, 50, 30)(_body, res);
      if (index === 2) return respond(malformed, 40, 20, 20)(_body, res);
      return respond(fourModels(true), 90, 60, 30)(_body, res);
    };
    const input = { ...generationInput(fixture, "recovery-five-d3"), maxAttempts: 2 };
    await expect(
      generateProjectSpec(pgProjectSpecGenerationDependencies(runtime), fixture.actor, input),
    ).rejects.toBeInstanceOf(BadGatewayError);
    expect(requests).toHaveLength(2);
    // Redémarrage des dépendances sur la même base : le meilleur candidat est relu.
    const restarted = pgProjectSpecGenerationDependencies(runtime);
    requests = [];
    handler = (_body, res, index) => {
      if (index === 1) return respond(fourModels(true), 100, 70, 30)(_body, res);
      return respond(fourModels(true), 100, 70, 30)(_body, res);
    };
    const resumed = await generateProjectSpec(restarted, fixture.actor, {
      ...input,
      manualRetry: true,
      maxAttempts: 2,
    });
    expect(resumed.status).toBe("spec_valid");
    expect(requests).toHaveLength(1);
    const resumedBody = requests[0]! as { messages?: { content?: string }[] };
    const repairMessage = resumedBody.messages?.find((message) => {
      const content = String(message.content ?? "");
      return content.includes('"repair"') || content.includes('"repairTask"');
    });
    const resumedPayload = JSON.parse(String(repairMessage?.content ?? "{}")) as {
      repair?: { candidate?: { models?: { key: string }[] } };
      repairTask?: { models?: { key: string }[] };
    };
    const resumedModels =
      resumedPayload.repair?.candidate?.models ?? resumedPayload.repairTask?.models ?? [];
    expect(resumedModels.map((entry) => entry.key)).toEqual([
      "formations",
      "sessions",
      "demandes",
      "equipe",
    ]);
    const generation = await owner.query<{ state: string; attempts_used: number }>(
      "SELECT state, attempts_used FROM project_spec_generations WHERE organization_id=$1 AND session_id=$2",
      [fixture.org, fixture.sessionId],
    );
    expect(generation.rows[0]).toEqual({ state: "completed", attempts_used: 1 });

    // Relance concurrente : une seule réservation achète un appel pour le tour.
    const concurrent = await makeFixture();
    await seedTemplate({
      key: "recovery-concurrent-d3",
      org: concurrent.org,
      assignedTo: concurrent.org,
      extra: templateExtra,
    });
    await frame(
      concurrent,
      framingOutput({
        capabilities: ["assistant", "lead_capture"],
        resourceIntents: [
          { ref: "formations", kind: "model", label: "Formation" },
          { ref: "sessions", kind: "model", label: "Session" },
          { ref: "demandes", kind: "model", label: "Demande" },
          { ref: "equipe", kind: "model", label: "Équipe" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "equipe", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = (_body, res, index) => {
      if (index === 1) return respond(fourModels(false), 80, 50, 30)(_body, res);
      if (index === 2) return respond(malformed, 40, 20, 20)(_body, res);
      return respond(fourModels(true), 90, 60, 30)(_body, res);
    };
    const concurrentInput = {
      ...generationInput(concurrent, "recovery-concurrent-d3"),
      maxAttempts: 2,
    };
    await expect(
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        concurrent.actor,
        concurrentInput,
      ),
    ).rejects.toBeInstanceOf(BadGatewayError);
    requests = [];
    let retryCalls = 0;
    handler = (_body, res) => {
      retryCalls += 1;
      setTimeout(
        () => respond(fourModels(true), 90, 60, 30)(_body, res),
        retryCalls === 1 ? 150 : 0,
      );
    };
    const deps = pgProjectSpecGenerationDependencies(runtime);
    const replayInput = { ...concurrentInput, manualRetry: true, waitTimeoutMs: 5_000 };
    const [left, right] = await Promise.all([
      generateProjectSpec(deps, concurrent.actor, replayInput),
      generateProjectSpec(
        pgProjectSpecGenerationDependencies(runtime),
        concurrent.actor,
        replayInput,
      ),
    ]);
    expect(retryCalls).toBe(1);
    expect(requests).toHaveLength(1);
    expect([left.replayed, right.replayed].sort()).toEqual([false, true]);
    expect(left.bundle).toEqual(right.bundle);

    // Ancien écrivain / autre exécution : sauvegarde refusée sans écrasement.
    const store = pgProjectSpecGenerationStore(runtime);
    const key = {
      organizationId: concurrent.org,
      actorId: concurrent.actor.id,
      sessionId: randomUUID(),
      generationHash: "a".repeat(64),
    };
    const executionA = randomUUID();
    const executionB = randomUUID();
    await store.reserve(key, "b".repeat(64), { repairRound: 0, executionId: executionA });
    const wrong = await store.saveCandidate(
      key,
      { version: 1, candidate: { value: fourModels(false) } },
      { turn: 0, executionId: executionB },
    );
    expect(wrong).toEqual({ saved: false, state: "owner_mismatch" });
    const wrongTurn = await store.saveCandidate(
      key,
      { version: 1, candidate: { value: fourModels(false) } },
      { turn: 2, executionId: executionA },
    );
    expect(wrongTurn.saved).toBe(false);
    const otherActor = await store.inspect({ ...key, actorId: randomUUID() });
    expect(otherActor).toBeNull();
  });

  it("F8 — corrèle usages, diagnostics et export expurgé sur fixture historique", async () => {
    const fixture = await makeFixture();
    const flowId = randomUUID();
    const authSessionId = randomUUID();
    const generationHash = "c".repeat(64);
    await owner.query(
      `INSERT INTO project_creations
         (id, organization_id, actor_id, auth_session_id, request, idempotency_key, status,
          commit_idempotency_key, state_token, generation_hash, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'composed',$7,$8,$9,now(),now())`,
      [
        flowId,
        fixture.org,
        fixture.actor.id,
        authSessionId,
        "Demande synthétique A2DM",
        `idem-${randomUUID()}`,
        randomUUID(),
        randomUUID(),
        generationHash,
      ],
    );
    // 2 cadrages + 16 compositions (fixture usages-synthetiques.json)
    const framingTokens = [11744, 11326];
    const compositionTours = [
      { tour: 0, attempts: [16810, 19406, 16190, 20911, 20596] },
      { tour: 1, attempts: [16692, 18371, 17975, 18035, 15252] },
      { tour: 2, attempts: [15919, 18680, 15420] },
      { tour: 3, attempts: [20064, 20976, 21212] },
    ];
    const usageIds: string[][] = compositionTours.map((tour) =>
      tour.attempts.map(() => randomUUID()),
    );
    let attemptNumber = 0;
    for (const total of framingTokens) {
      attemptNumber += 1;
      const id = randomUUID();
      await owner.query(
        `INSERT INTO ai_usage_events
           (organization_id, provider_id, provider_label, model, usage, prompt_tokens,
            completion_tokens, total_tokens, attempt_id, attempt_number, actor_id, session_id,
            phase, usage_quality, accounting_state, created_at)
         VALUES ($1,$2,'D3 Provider','d3-model','{}',$3,$4,$5,$6,$7,$8,$9,'project_creation.brief','measured','recorded',now())`,
        [
          fixture.org,
          fixture.providerId,
          Math.floor(total / 2),
          total - Math.floor(total / 2),
          total,
          id,
          attemptNumber,
          fixture.actor.id,
          flowId,
        ],
      );
    }
    for (const [tourIndex, tour] of compositionTours.entries()) {
      for (const [attemptIndex, total] of tour.attempts.entries()) {
        attemptNumber += 1;
        await owner.query(
          `INSERT INTO ai_usage_events
             (organization_id, provider_id, provider_label, model, usage, prompt_tokens,
              completion_tokens, total_tokens, attempt_id, attempt_number, actor_id, session_id,
              phase, usage_quality, accounting_state, created_at)
           VALUES ($1,$2,'D3 Provider','d3-model','{}',$3,$4,$5,$6,$7,$8,$9,'project_creation.spec','measured','recorded',now())`,
          [
            fixture.org,
            fixture.providerId,
            Math.floor(total / 2),
            total - Math.floor(total / 2),
            total,
            usageIds[tourIndex]![attemptIndex]!,
            tourIndex * 10 + attemptIndex + 1,
            fixture.actor.id,
            flowId,
          ],
        );
      }
    }
    // Trois diagnostics de composition seulement (tours 0, 1 et 3).
    for (const round of [0, 1, 3]) {
      const ids =
        round === 3
          ? usageIds[3]!
          : round === 0
            ? usageIds[0]!.slice(0, 2)
            : usageIds[1]!.slice(0, 1);
      await owner.query(
        `INSERT INTO project_ai_repair_runs
           (organization_id, actor_id, session_id, phase, dedup_key, repair_round, state,
            attempts_used, attempt_ids, execution_id, attempt_turn, started_at, finished_at,
            failure_code, attempt_logs, failure_analysis, selection, revision, updated_at)
         VALUES ($1,$2,$3,'spec',$4,$5,'failed',$6,$7::uuid[],$8,$5,now()-interval '1 second',now(),
                 'generation_draft','[]'::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,now())`,
        [
          fixture.org,
          fixture.actor.id,
          flowId,
          generationHash,
          round,
          ids.length,
          ids,
          randomUUID(),
          JSON.stringify({
            rootCauses: [{ category: "generation_draft", cause: "Statut par défaut manquant" }],
            outputExcerpt: "MARQUEUR-PRIVE-INTERDIT",
          }),
          JSON.stringify({ templateKey: "a2dm-gallery" }),
          JSON.stringify({ revisionNumber: 1 }),
        ],
      );
    }
    await owner.query(
      `INSERT INTO project_spec_generations
         (organization_id, actor_id, session_id, generation_hash, framing_request_hash, state,
          result, attempts_used, attempt_ids, repair_round, attempt_turn, attempt_logs,
          failure_analysis, working_state, last_activity_at)
       VALUES ($1,$2,$3,$4,$5,'completed',$6::jsonb,1,$7::uuid[],3,3,'[]'::jsonb,
               $8::jsonb,$9::jsonb,now())`,
      [
        fixture.org,
        fixture.actor.id,
        flowId,
        generationHash,
        "d".repeat(64),
        JSON.stringify({
          version: 1,
          status: "spec_valid",
          specValid: true,
          systemPrompt: "MARQUEUR-PRIVE-INTERDIT",
        }),
        [usageIds[3]![0]!],
        JSON.stringify({ outputExcerpt: "MARQUEUR-PRIVE-INTERDIT" }),
        JSON.stringify({
          version: 1,
          candidate: { value: { metadata: { name: "MARQUEUR-PRIVE-INTERDIT" } } },
        }),
      ],
    );
    await owner.query(
      `INSERT INTO project_creation_journal_events
         (organization_id, flow_id, actor_id, session_id, phase, stage, seq, tone, duration_ms,
          run_id, attempt_id, occurred_at, created_at)
       VALUES ($1,$2,$3,$4,'compose','generation',1,'step',10,$5,$6,now()-interval '2 second',now())`,
      [fixture.org, flowId, fixture.actor.id, authSessionId, randomUUID(), usageIds[0]![0]!],
    );
    const journal = await readProjectCreationJournal(owner, fixture.actor, flowId);
    expect(journal).not.toBeNull();
    const text = JSON.stringify(journal);
    expect(text).not.toContain("MARQUEUR-PRIVE-INTERDIT");
    expect(text).not.toContain("state_token");
    expect(text).not.toContain("auth_session_id");
    expect(text).not.toContain('"working_state":');
    const diagnostics = (journal as { diagnostics: Record<string, unknown> }).diagnostics as {
      usage: {
        totalTokens: number;
        compositionTokens: number;
        byPhase: { phase: string; calls: number; tokens: number }[];
      };
      composition: {
        calls: number;
        tokens: number;
        detailedDiagnostics: number;
        withoutDetailedDiagnostic: number;
        lastTurn: number;
        lastTurnTokens: number;
      };
      correlation: { lastTurnCorrelation: string };
      flowStatus: string;
      planExists: boolean;
    };
    expect(diagnostics.usage.totalTokens).toBe(315_579);
    expect(diagnostics.usage.compositionTokens).toBe(292_509);
    expect(diagnostics.composition).toMatchObject({
      calls: 16,
      tokens: 292_509,
      detailedDiagnostics: 3,
      withoutDetailedDiagnostic: 13,
      lastTurn: 3,
      lastTurnTokens: 62_252,
    });
    expect(diagnostics.correlation.lastTurnCorrelation).toBe("correlated");
    expect(diagnostics.flowStatus).toBe("composed");
    expect(diagnostics.planExists).toBe(false);
    expect((journal as { events: unknown[] }).events).toHaveLength(1);
    expect((journal as { eventsIncomplete: boolean }).eventsIncomplete).toBe(false);

    // Contrôle d'accès local au journal : un lecteur sans droit compose est refusé,
    // un autre acteur du tenant ne voit pas le parcours.
    const reader = await makeFixture("lecteur");
    await expect(readProjectCreationJournal(owner, reader.actor, flowId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const otherUser = await makeUser(owner, `${randomUUID()}@d3.test`);
    await addMembership(owner, fixture.org, otherUser, "admin");
    expect(
      await readProjectCreationJournal(owner, { ...fixture.actor, id: otherUser }, flowId),
    ).toBeNull();

    // Limite de taille des événements : eventsIncomplete calculé après limite,
    // les totaux restent disponibles.
    await owner.query(
      `INSERT INTO project_creation_journal_events
         (organization_id, flow_id, actor_id, session_id, phase, stage, seq, duration_ms,
          run_id, occurred_at)
       SELECT $1,$2,$3,$4,'compose','draft',g,'0'::int,$5,now()
         FROM generate_series(2, 520) g`,
      [fixture.org, flowId, fixture.actor.id, authSessionId, randomUUID()],
    );
    const truncated = await readProjectCreationJournal(owner, fixture.actor, flowId);
    expect((truncated as { events: unknown[] }).events).toHaveLength(500);
    expect((truncated as { eventsIncomplete: boolean }).eventsIncomplete).toBe(true);
    expect((truncated as { diagnostics: typeof diagnostics }).diagnostics.usage.totalTokens).toBe(
      315_579,
    );
  });

  it("F6 — projette le contexte template complet et prouve catalogue, sessions, collecte native", async () => {
    const fixture = await makeFixture();
    const raw = a2dmTemplateManifest("gallery-and-collect");
    await seedTemplate({
      key: "a2dm-gallery-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: raw.capabilities,
        identificationModes: raw.identificationModes,
        recommendation: raw.recommendation,
        params: raw.params,
        data: raw.data,
      },
    });
    await frame(
      fixture,
      framingOutput({
        name: "A2DM Formation synthétique",
        orientation: "website",
        orientations: ["website", "assistant"],
        capabilities: ["website", "business_models", "lead_capture", "business_views", "assistant"],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: ["messages", "modelForm", "data"],
          requiredContracts: [
            { key: "gallery", version: 1, provider: "fiche_model" },
            { key: "sessions", version: 1, provider: "business_view" },
          ],
        },
        resourceIntents: [
          { ref: "formations", kind: "model", label: "Formation" },
          { ref: "sessions", kind: "model", label: "Session" },
          { ref: "demandes", kind: "model", label: "Demande" },
          { ref: "equipe", kind: "model", label: "Équipe" },
          { ref: "prochaines-sessions", kind: "business_view", label: "Prochaines sessions" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "equipe", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      a2dmDraft({ galleryBinding: true, sessionsView: true, collectModel: true }),
      140,
      90,
      50,
    );
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "a2dm-gallery-d3"),
    );
    expect(result.status, JSON.stringify(result.coverage)).toBe("spec_valid");
    expect(result).toMatchObject({ specValid: true, resolved: false, readyToProvision: false });
    expect(requests).toHaveLength(1);
    const body = requests[0]! as { messages?: { content?: string }[] };
    const user = body.messages
      ?.map((message) => String(message.content ?? ""))
      .find((content) => content.includes('"selectedTemplate"'));
    expect(user).toBeDefined();
    const submitted = JSON.parse(user ?? "{}") as {
      selectedTemplate?: {
        dataContracts?: { key: string; schema?: { properties?: Record<string, unknown> } }[];
        params?: { count: number; items: { key: string; default: unknown }[] };
        defaultsNote?: string;
      };
    };
    const galleryContract = submitted.selectedTemplate?.dataContracts?.find(
      (contract) => contract.key === "gallery",
    );
    expect(galleryContract?.schema?.properties).toHaveProperty("items");
    expect(submitted.selectedTemplate?.dataContracts?.some((c) => c.key === "sessions")).toBe(true);
    expect(submitted.selectedTemplate?.params?.count).toBe(3);
    expect(submitted.selectedTemplate?.params?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "title", default: "A2DM Formation" }),
      ]),
    );
    expect(submitted.selectedTemplate?.defaultsNote).toContain("omise conserve");
    expect(result.coverage.complete).toBe(true);
    expect(result.coverage.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          capability: "data_collection",
          surface: "page",
          resourceRefs: ["demandes"],
        }),
      ]),
    );
    expect(result.bundle?.spec.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ contractKey: "gallery", mode: "fiche_model" }),
        expect.objectContaining({ contractKey: "sessions", mode: "business_view" }),
      ]),
    );
    expect(result.bundle?.spec.dependencies.models.some((model) => model.ref === "demandes")).toBe(
      true,
    );

    // Template sans formulaire natif : la collecte n'est pas couverte et aucun
    // nouvel appel IA automatique n'est déclenché pour une lacune de template.
    const negative = await makeFixture();
    const rawNegative = a2dmTemplateManifest("gallery-only");
    await seedTemplate({
      key: "a2dm-gallery-only-d3",
      org: negative.org,
      assignedTo: negative.org,
      extra: {
        capabilities: rawNegative.capabilities,
        identificationModes: rawNegative.identificationModes,
        recommendation: rawNegative.recommendation,
        params: rawNegative.params,
        data: rawNegative.data,
      },
    });
    await frame(
      negative,
      framingOutput({
        name: "A2DM galerie seule",
        orientation: "website",
        orientations: ["website"],
        capabilities: ["website", "lead_capture"],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: ["messages", "data"],
          requiredContracts: [{ key: "gallery", version: 1, provider: "fiche_model" }],
        },
        resourceIntents: [
          { ref: "formations", kind: "model", label: "Formation" },
          { ref: "sessions", kind: "model", label: "Session" },
          { ref: "equipe", kind: "model", label: "Équipe" },
          { ref: "demandes", kind: "model", label: "Demande" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "equipe", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      a2dmDraft({ galleryBinding: true, sessionsView: false, collectModel: true }),
      90,
      60,
      30,
    );
    const blockedResult = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      negative.actor,
      generationInput(negative, "a2dm-gallery-only-d3"),
    );
    expect(requests).toHaveLength(0);
    expect(blockedResult.status).toBe("blocked");
    expect(blockedResult.specValid).toBe(false);
    expect(blockedResult.diagnostics.map((d) => d.code)).toContain("template_form_missing");
    expect(blockedResult.generationHash).toBeNull();
  });

  it("P0 : galerie A2DM, choix de fiche sur place, rejeu sans nouveau débit", async () => {
    const fixture = await makeFixture();
    const tpl = a2dmTemplateManifest("gallery-only");
    const key = "a2dm-chat-recovery";
    await seedTemplate({
      key,
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: tpl.capabilities,
        identificationModes: tpl.identificationModes,
        recommendation: tpl.recommendation,
        params: tpl.params,
        data: tpl.data,
      },
    });
    const raw = a2dmDraft({ galleryBinding: true, sessionsView: false, collectModel: true });
    await frame(
      fixture,
      framingOutput({
        name: "A2DM",
        orientation: "website",
        orientations: ["website", "assistant"],
        capabilities: [
          "website",
          "assistant",
          "public_chat",
          "business_models",
          "lead_capture",
          "data_collection",
        ],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: ["messages", "data"],
          requiredContracts: [{ key: "gallery", version: 1, provider: "fiche_model" }],
        },
        resourceIntents: raw.models.map((m) => ({ ref: m.key, kind: "model", label: m.label })),
        decisions: raw.models.map((m) => ({
          kind: "set_model_ownership",
          modelRef: m.key,
          ownershipPolicy: "shared",
        })),
      }),
    );
    const { collectionModelKeys: _targets, ...project } = raw.project;
    handler = respond({ ...raw, project }, 90, 60, 30);
    const deps = pgProjectSpecGenerationDependencies(runtime);
    const input = generationInput(fixture, key);
    const prior = await generateProjectSpec(deps, fixture.actor, input);
    expect(prior.coverage.capabilities.filter((c) => !c.covered).map((c) => c.reason)).toEqual([
      "collection_target_required",
    ]);
    expect(requests).toHaveLength(1);
    const sourceHash = prior.generationHash;
    if (!sourceHash) throw new Error("Empreinte de la préparation absente");
    const select = (key: string) =>
      generateProjectSpec(deps, fixture.actor, {
        ...input,
        collectionSelection: { key, sourceHash },
      });
    await expect(select("inconnu")).rejects.toThrow();
    const [chosen, replay] = await Promise.all([select("demandes"), select("demandes")]);
    expect(chosen.status).toBe("spec_valid");
    expect(chosen.generationHash).not.toBe(sourceHash);
    expect(replay.generationHash).toBe(chosen.generationHash);
    expect(chosen.bundle?.spec.project.config.fiches.map((f) => f.key)).toEqual(["demandes"]);
    expect(chosen.bundle?.spec.dependencies.models).toEqual(prior.bundle?.spec.dependencies.models);
    expect(chosen.bundle?.spec.bindings).toEqual(prior.bundle?.spec.bindings);
    expect(chosen.bundle?.spec.project.activationRequested).toBe(false);
    expect(chosen.ai).toBeNull();
    expect(requests).toHaveLength(1);
    expect((await generateProjectSpec(deps, fixture.actor, input)).status).toBe("blocked");
  });

  it("F2 — corrige uniquement le statut fautif sans refabriquer source ni galerie", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "a2dm-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme", "data"],
        identificationModes: ["internal", "anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
        data: {
          contracts: [
            {
              key: "gallery",
              label: "Galerie",
              version: 1,
              provider: "fiche_model",
              schema: {
                type: "object",
                properties: {
                  items: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { title: { type: "string" } },
                      required: ["title"],
                    },
                  },
                },
                required: ["items"],
              },
            },
          ],
        },
      },
    });
    await frame(
      fixture,
      framingOutput({
        capabilities: ["assistant"],
        resourceIntents: [{ ref: "formations", kind: "model", label: "Formation" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
        ],
      }),
    );
    const model = (statuses: unknown[]) => ({
      key: "formations",
      label: "Formation",
      description: "Catalogue synthétique des formations",
      intent: "Présenter les formations",
      fields: [{ name: "titre", label: "Titre", type: "text", required: true }],
      statuses,
      renderTemplate: "{{titre}}",
      instructions: "Descriptions factuelles synthétiques.",
      ownershipPolicy: "shared",
      role: null,
    });
    const sources = [
      {
        modelKey: "formations",
        enabled: true,
        mode: "all",
        fieldUsage: { titre: "context_and_source" },
        recordRefs: [],
      },
    ];
    const ficheBindings = [
      {
        contractKey: "gallery",
        surface: "page",
        modelKey: "formations",
        mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
        conditions: [],
        maxRows: 100,
      },
    ];
    const broken = {
      ...draftOutput({
        models: [
          model([
            { key: "draft", label: "Brouillon", color: "#a0aec0" },
            { key: "published", label: "Publié", color: "#2f855a" },
          ]),
        ],
        sources,
      }),
      ficheBindings,
    };
    const fixed = {
      ...draftOutput({
        models: [
          model([
            { key: "draft", label: "Brouillon", color: "#a0aec0", isDefault: true },
            { key: "published", label: "Publié", color: "#2f855a" },
          ]),
        ],
        sources,
      }),
      ficheBindings,
    };
    requests = [];
    let call = 0;
    handler = (_body, res) => {
      call += 1;
      return respond(call === 1 ? broken : fixed, 80, 50, 30)(_body, res);
    };
    const result = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "a2dm-d3"),
    );
    expect(result.status, JSON.stringify(result.coverage)).toBe("spec_valid");
    expect(result.bundle?.spec.dependencies.models[0]?.definition.statuses).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "draft", isDefault: true })]),
    );
    expect(result.bundle?.spec.dependencies.models[0]?.definition.statuses).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "published" })]),
    );
    expect(result.bundle?.spec.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contractKey: "gallery",
          mode: "fiche_model",
          modelRef: "formations",
          mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
        }),
      ]),
    );
    expect(requests).toHaveLength(2);
    const second = requests[1]!;
    const messages = (second.messages ?? []) as { role?: string; content?: string }[];
    const repairMessage = messages.find((message) => {
      const content = String(message.content ?? "");
      return content.includes('"repair"') || content.includes('"repairTask"');
    });
    const userContent = JSON.parse((repairMessage?.content ?? "{}") as string) as {
      repair?: { errors?: { code: string; path?: string; cause?: string }[] };
      repairTask?: {
        kind?: string;
        diagnostic?: { code: string; path?: string; cause?: string };
      };
    };
    if (userContent.repairTask !== undefined) {
      expect(userContent.repairTask).toMatchObject({
        kind: "replace_model_statuses",
        diagnostic: { path: "/models/0/statuses", cause: "status_default_missing" },
      });
      expect(JSON.stringify(userContent)).not.toContain("sources.model");
      expect(JSON.stringify(userContent)).not.toContain("ficheBindings.item");
    } else {
      const repairErrors = userContent.repair?.errors ?? [];
      expect(repairErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: "/models/0/statuses",
            cause: "status_default_missing",
          }),
        ]),
      );
      expect(repairErrors.some((error) => error.code === "sources.model")).toBe(false);
      expect(repairErrors.some((error) => error.code === "ficheBindings.item")).toBe(false);
    }
  });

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
    expect(result.revision).toEqual({
      id: confirmedRevisionBySession.get(fixture.sessionId),
      revisionNumber: 1,
      canonicalDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      current: true,
    });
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
    expect(parsed.bundle.spec.dependencies.models[0]?.definition.retrieval).toMatchObject({
      mode: "search_v2",
      indexFields: [{ name: "titre" }, { name: "contenu" }],
    });
    expect(parsed.bundle.spec.dependencies.modelVersions[0]?.definition.retrieval).toBeUndefined();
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
        resourceIntents: [
          { ref: "produits", kind: "model", label: "Produits" },
          { ref: "ventes", kind: "business_view", label: "Ventes" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
        ],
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
        resourceIntents: [
          { ref: "ventes", kind: "model", label: "Ventes" },
          { ref: "total-ventes", kind: "business_view", label: "Total ventes" },
        ],
        decisions: [{ kind: "set_model_ownership", modelRef: "ventes", ownershipPolicy: "shared" }],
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
        resourceIntents: [
          { ref: "profil-client", kind: "model", label: "Profil client" },
          { ref: "reservations-owner", kind: "model", label: "Réservations privées" },
        ],
        decisions: [
          {
            kind: "set_identification_mode",
            surface: "page",
            identificationMode: "registered",
          },
          { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: true },
          { kind: "set_profile_model", modelRef: "profil-client" },
          { kind: "set_model_ownership", modelRef: "profil-client", ownershipPolicy: "shared" },
          {
            kind: "set_model_ownership",
            modelRef: "reservations-owner",
            ownershipPolicy: "owner",
          },
        ],
      }),
    );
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
      generationInput(fixture, "registered-owner-d3"),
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
      generateProjectSpec(pgProjectSpecGenerationDependencies(runtime), reader.actor, {
        ...generationInput(fixture, "valid-d3"),
        sessionId: reader.sessionId,
      }),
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
      {
        sessionId: fixture.sessionId,
        revisionId: randomUUID(),
        selectedTemplate: {
          publisherId: "onirtech",
          key: "injection-d3",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(noFraming.status).toBe("blocked");
    expect(noFraming.diagnostics.map((d) => d.code)).toContain("confirmed_revision_required");

    await frame(fixture, framingOutput());
    const timeline: { stage: string; rule: string | undefined }[] = [];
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
        pgProjectSpecGenerationDependencies(runtime, (stage, detail) =>
          timeline.push({ stage, rule: detail?.rule }),
        ),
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
      failure_code: "generation_draft:view.source",
    });
    expect(timeline).toContainEqual({ stage: "generation_draft", rule: "view.source" });
    expect(timeline.map((e) => e.stage)).not.toContain("assembly");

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
    expect(wrongSession.diagnostics.map((d) => d.code)).toContain("confirmed_revision_required");

    // DSL malforme (métrique invalide) : parseProjectBundle refuse, aucun spec.
    const badDsl = await makeFixture();
    await seedTemplate({
      key: "bad-dsl-d3",
      org: badDsl.org,
      assignedTo: badDsl.org,
      extra: {
        capabilities: ["messages", "knowledge", "data"],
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
    expect(requests).toHaveLength(3);
    const failedBundle = (
      await owner.query<{
        failure_code: string;
        attempts_used: number;
        attempt_logs: unknown[];
        failure_analysis: unknown;
      }>(
        "SELECT failure_code, attempts_used, attempt_logs, failure_analysis FROM project_spec_generations WHERE organization_id=$1 AND state='failed' ORDER BY created_at DESC LIMIT 1",
        [badDsl.org],
      )
    ).rows[0];
    expect(failedBundle?.failure_code).toBe("generation_bundle:schema_invalid");
    expect(failedBundle?.attempts_used).toBe(3);
    expect(failedBundle?.attempt_logs).toHaveLength(3);
    expect(failedBundle?.failure_analysis).not.toBeNull();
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

  async function frameOnly(fixture: Fixture, output: unknown) {
    requests = [];
    handler = respond(output, 100, 60, 40);
    const result = await frameProjectBrief(pgProjectFramingDependencies(runtime), fixture.actor, {
      sessionId: fixture.sessionId,
      request: "Cadrage synthétique avec question structurée",
      target: fixture.target,
    });
    requests = [];
    return result;
  }

  function decisionFraming(openQuestions: unknown[] = []) {
    return framingOutput({
      capabilities: ["assistant", "registered_users"],
      criteria: { identificationMode: "internal", requiredCapabilities: ["messages"] },
      openQuestions,
      resourceIntents: [{ ref: "profil", kind: "model", label: "Profil" }],
      decisions: [{ kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" }],
    });
  }

  function answerDraft(
    decisions: unknown[] = [],
    openQuestions: unknown[] = [],
  ): { brief: Record<string, unknown>; framing: Record<string, unknown> } {
    const base = decisionFraming(openQuestions);
    const pageMode = decisions.find(
      (decision) =>
        decision !== null &&
        typeof decision === "object" &&
        (decision as { kind?: unknown }).kind === "set_identification_mode" &&
        (decision as { surface?: unknown }).surface === "page",
    ) as { identificationMode?: string } | undefined;
    return {
      brief: base.brief as Record<string, unknown>,
      framing: {
        ...base.framing,
        ...(pageMode?.identificationMode === undefined
          ? {}
          : {
              criteria: {
                ...(base.framing.criteria as Record<string, unknown>),
                identificationMode: pageMode.identificationMode,
              },
            }),
        decisions: [...(base.framing.decisions as unknown[]), ...decisions],
      },
    };
  }

  it("sélectionne une option structurée sans IA, invalide l'ancienne révision et revalide le template", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "identification-revalidation",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm"],
        identificationModes: ["anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const framed = await frameOnly(
      fixture,
      decisionFraming([
        {
          id: "q1",
          question: "Quel niveau d'accès pour les utilisateurs ?",
          affects: "security",
          why: "L'identification change les critères du template.",
          options: [
            {
              id: "anon",
              label: "Accès anonyme",
              decisions: [
                {
                  kind: "set_identification_mode",
                  surface: "page",
                  identificationMode: "anonymous",
                },
              ],
            },
            {
              id: "registered",
              label: "Comptes inscrits",
              decisions: [
                {
                  kind: "set_identification_mode",
                  surface: "page",
                  identificationMode: "registered",
                },
                {
                  kind: "set_registration_policy",
                  approvalRequired: true,
                  twoFactorRequired: true,
                },
                { kind: "set_profile_model", modelRef: "profil" },
              ],
            },
          ],
        },
      ]),
    );
    expect(framed.status).toBe("needs_confirmation");
    const oldRevision = framed.revision.revisionNumber;
    const selected = await selectProjectCreationOption(
      pgProjectFramingDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        expectedRevision: oldRevision,
        questionId: "q1",
        optionId: "registered",
      },
    );
    expect(requests).toHaveLength(0);
    expect(selected.revision.revisionNumber).toBe(oldRevision + 1);
    const selectedRow = (
      await owner.query<{ provenance: Record<string, unknown> }>(
        "SELECT provenance FROM project_creation_revisions WHERE organization_id=$1 AND id=$2",
        [fixture.org, selected.revision.id],
      )
    ).rows[0];
    expect(selectedRow?.provenance).toMatchObject({ origin: "structured_selection" });
    expect(selected.framing.criteria.identificationMode).toBe("registered");
    expect(selected.framing.openQuestions).toEqual([]);
    expect(selected.framing.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "set_identification_mode",
          identificationMode: "registered",
        }),
      ]),
    );
    const oldRow = (
      await owner.query<{ status: string }>(
        "SELECT status FROM project_creation_revisions WHERE organization_id=$1 AND session_id=$2 AND revision_number=$3",
        [fixture.org, fixture.sessionId, oldRevision],
      )
    ).rows[0];
    expect(oldRow?.status).toBe("superseded");
    await expect(
      selectProjectCreationOption(pgProjectFramingDependencies(runtime), fixture.actor, {
        sessionId: fixture.sessionId,
        expectedRevision: oldRevision,
        questionId: "q1",
        optionId: "anon",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const confirmed = await confirmProjectCreationRevision(
      pgProjectFramingDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: selected.revision.id,
        expectedRevision: selected.revision.revisionNumber,
      },
    );
    expect(confirmed.status).not.toBe("refused");
    const otherActor = await makeFixture();
    const isolated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      otherActor.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "identification-revalidation",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(isolated.status).toBe("blocked");
    expect(isolated.diagnostics.map((d) => d.code)).toContain("confirmed_revision_required");
    expect(requests).toHaveLength(0);
    requests = [];
    const blocked = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "identification-revalidation",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(blocked.status).toBe("blocked");
    expect(blocked.specValid).toBe(false);
    expect(blocked.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining(["selected_template_incompatible"]),
    );
    expect(requests).toHaveLength(0);
  });

  it("interprète les réponses libres françaises et malagasy par le LLM, gère ambiguïté, rejeu et conflit tardif", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "answer-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "modelForm"],
        identificationModes: ["internal", "anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const framed = await frameOnly(
      fixture,
      decisionFraming([
        {
          id: "q1",
          question: "Comment les visiteurs accèdent-ils au service ?",
          affects: "security",
          why: "Le mode d'identification change le canal.",
        },
      ]),
    );
    const initial = framed.revision.revisionNumber;
    requests = [];
    handler = respond(
      answerDraft([
        { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
      ]),
      60,
      30,
      30,
    );
    const french = await answerProjectCreationQuestion(
      pgProjectFramingDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        expectedRevision: initial,
        questionId: "q1",
        answer: "Pas de compte : accès anonyme uniquement.",
      },
    );
    expect(requests).toHaveLength(1);
    expect(french.revision.revisionNumber).toBe(initial + 1);
    const frenchRow = (
      await owner.query<{ provenance: Record<string, unknown>; ai: { totalTokens?: number } }>(
        "SELECT provenance, ai FROM project_creation_revisions WHERE organization_id=$1 AND id=$2",
        [fixture.org, french.revision.id],
      )
    ).rows[0];
    expect(frenchRow?.provenance).toMatchObject({ origin: "free_text_answer" });
    expect(french.framing.criteria.identificationMode).toBe("anonymous");
    expect(french.framing.openQuestions).toEqual([]);
    expect(frenchRow?.ai.totalTokens).toBe(60);
    const replay = await answerProjectCreationQuestion(
      pgProjectFramingDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        expectedRevision: initial,
        questionId: "q1",
        answer: "Pas de compte : accès anonyme uniquement.",
      },
    );
    expect(replay.replayed).toBe(true);
    expect(requests).toHaveLength(1);

    const mgFixture = await makeFixture();
    await seedTemplate({
      key: "answer-mg-d3",
      org: mgFixture.org,
      assignedTo: mgFixture.org,
      extra: {
        capabilities: ["messages", "modelForm"],
        identificationModes: ["internal", "anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const mgFramed = await frameOnly(
      mgFixture,
      decisionFraming([
        {
          id: "q1",
          question: "Comment les visiteurs accèdent-ils au service ?",
          affects: "security",
          why: "Le mode d'identification change le canal.",
        },
      ]),
    );
    requests = [];
    handler = respond(
      answerDraft([
        { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
      ]),
      50,
      25,
      25,
    );
    const malagasy = await answerProjectCreationQuestion(
      pgProjectFramingDependencies(runtime),
      mgFixture.actor,
      {
        sessionId: mgFixture.sessionId,
        expectedRevision: mgFramed.revision.revisionNumber,
        questionId: "q1",
        answer: "Tsy misy kaonty, olona tsotra ihany.",
      },
    );
    expect(requests).toHaveLength(1);
    expect(malagasy.framing.criteria.identificationMode).toBe("anonymous");

    const ambiguousFixture = await makeFixture();
    await seedTemplate({
      key: "answer-ambiguity-d3",
      org: ambiguousFixture.org,
      assignedTo: ambiguousFixture.org,
      extra: {
        capabilities: ["messages", "modelForm"],
        identificationModes: ["internal", "anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const ambiguousFramed = await frameOnly(
      ambiguousFixture,
      decisionFraming([
        {
          id: "q1",
          question: "Comment les visiteurs accèdent-ils au service ?",
          affects: "security",
          why: "Le mode d'identification change le canal.",
        },
      ]),
    );
    requests = [];
    handler = respond(
      answerDraft(
        [],
        [
          {
            id: "q2",
            question: "Souhaitez-vous un accès sans compte ?",
            affects: "security",
            why: "La réponse est ambiguë.",
            options: [
              {
                id: "anon",
                label: "Oui, sans compte",
                decisions: [
                  {
                    kind: "set_identification_mode",
                    surface: "page",
                    identificationMode: "anonymous",
                  },
                ],
              },
            ],
          },
        ],
      ),
      40,
      20,
      20,
    );
    const ambiguous = await answerProjectCreationQuestion(
      pgProjectFramingDependencies(runtime),
      ambiguousFixture.actor,
      {
        sessionId: ambiguousFixture.sessionId,
        expectedRevision: ambiguousFramed.revision.revisionNumber,
        questionId: "q1",
        answer: "Peut-être, cela dépend des visiteurs.",
      },
    );
    expect(ambiguous.framing.openQuestions.map((q) => q.id)).toEqual(["q2"]);
    expect(ambiguous.framing.criteria.identificationMode).toBe("internal");
    await expect(
      confirmProjectCreationRevision(
        pgProjectFramingDependencies(runtime),
        ambiguousFixture.actor,
        {
          sessionId: ambiguousFixture.sessionId,
          revisionId: ambiguous.revision.id,
          expectedRevision: ambiguous.revision.revisionNumber,
        },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    const chosen = await selectProjectCreationOption(
      pgProjectFramingDependencies(runtime),
      ambiguousFixture.actor,
      {
        sessionId: ambiguousFixture.sessionId,
        expectedRevision: ambiguous.revision.revisionNumber,
        questionId: "q2",
        optionId: "anon",
      },
    );
    expect(chosen.framing.openQuestions).toEqual([]);
    expect(chosen.framing.criteria.identificationMode).toBe("anonymous");

    // Réponse IA tardive : une sélection concurrente a déjà créé une révision plus récente.
    const raceFixture = await makeFixture();
    await seedTemplate({
      key: "answer-race-d3",
      org: raceFixture.org,
      assignedTo: raceFixture.org,
      extra: {
        capabilities: ["messages", "modelForm"],
        identificationModes: ["internal", "anonymous", "contact"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const raceFramed = await frameOnly(
      raceFixture,
      decisionFraming([
        {
          id: "q1",
          question: "Quel mode d'accès ?",
          affects: "security",
          why: "Change le canal.",
          options: [
            {
              id: "anon",
              label: "Anonyme",
              decisions: [
                {
                  kind: "set_identification_mode",
                  surface: "page",
                  identificationMode: "anonymous",
                },
              ],
            },
          ],
        },
      ]),
    );
    requests = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    handler = async (_body, res) => {
      entered();
      await gate;
      json(res, 200, {
        choices: [
          {
            message: {
              content: JSON.stringify(
                answerDraft([
                  {
                    kind: "set_identification_mode",
                    surface: "page",
                    identificationMode: "contact",
                  },
                ]),
              ),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
      });
    };
    const usageBefore = Number(
      (
        await owner.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM ai_usage_events WHERE organization_id=$1",
          [raceFixture.org],
        )
      ).rows[0]!.n,
    );
    const late = answerProjectCreationQuestion(
      pgProjectFramingDependencies(runtime),
      raceFixture.actor,
      {
        sessionId: raceFixture.sessionId,
        expectedRevision: raceFramed.revision.revisionNumber,
        questionId: "q1",
        answer: "Accès avec contact.",
      },
    );
    await started;
    const chosenRace = await selectProjectCreationOption(
      pgProjectFramingDependencies(runtime),
      raceFixture.actor,
      {
        sessionId: raceFixture.sessionId,
        expectedRevision: raceFramed.revision.revisionNumber,
        questionId: "q1",
        optionId: "anon",
      },
    );
    release();
    await expect(late).rejects.toBeInstanceOf(ConflictError);
    expect(requests).toHaveLength(1);
    const usageAfter = Number(
      (
        await owner.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM ai_usage_events WHERE organization_id=$1",
          [raceFixture.org],
        )
      ).rows[0]!.n,
    );
    expect(usageAfter).toBeGreaterThan(usageBefore);
    const current = (
      await owner.query<{ revision_number: number; status: string; criteria: unknown }>(
        `SELECT revision_number, status, framing->'criteria' AS criteria
           FROM project_creation_revisions
          WHERE organization_id=$1 AND session_id=$2 AND status='proposed'`,
        [raceFixture.org, raceFixture.sessionId],
      )
    ).rows;
    expect(current).toHaveLength(1);
    expect(current[0]?.revision_number).toBe(chosenRace.revision.revisionNumber);
    expect(
      (current[0]?.criteria as { identificationMode?: string } | undefined)?.identificationMode,
    ).toBe("anonymous");
  });

  it("fait évoluer le cadrage complet en FR/MG (champs métier, ressource, fonctionnalité) et persiste le diff", async () => {
    for (const variant of [
      {
        lang: "fr",
        answer: "Ajoute les champs nom, email et téléphone et une ressource demandes.",
      },
      { lang: "mg", answer: "Manampio faritra vaovao sy saha vaovao ho an'ny fanaraha-maso." },
    ] as const) {
      const fixture = await makeFixture();
      await seedTemplate({
        key: `clarify-${variant.lang}-d3`,
        org: fixture.org,
        assignedTo: fixture.org,
        extra: {
          capabilities: ["messages", "modelForm", "data"],
          identificationModes: ["internal", "anonymous"],
          recommendation: { scope: "generalist", orientations: ["assistant"] },
        },
      });
      const framed = await frameOnly(
        fixture,
        decisionFraming([
          {
            id: "q1",
            question:
              variant.lang === "fr"
                ? "Quels champs métier faut-il collecter ?"
                : "Inona avy ireo saha ilaina?",
            affects: "data",
            why: "Le besoin métier précise les ressources et les champs.",
          },
        ]),
      );
      const base = decisionFraming();
      const evolved = {
        brief: {
          ...base.brief,
          objective:
            variant.lang === "fr"
              ? "Collecter les demandes avec nom, email et téléphone"
              : "Manangona fangatahana misy anarana sy mailaka",
          requestedCapabilities:
            variant.lang === "fr" ? ["assistant", "data_collection"] : ["assistant"],
        },
        framing: {
          ...base.framing,
          intentions:
            variant.lang === "fr"
              ? [
                  "Obtenir un projet synthétique conforme",
                  "Collecter nom, email, téléphone et suivre les demandes",
                ]
              : ["Manampy ny mpampiasa hamaly fanontaniana", "Fanaraha-maso ny fangatahana"],
          resourceIntents:
            variant.lang === "fr"
              ? [
                  {
                    ref: "profil",
                    kind: "model",
                    label: "Profil",
                    description: "Champs : nom, email",
                  },
                  {
                    ref: "demandes",
                    kind: "model",
                    label: "Demandes",
                    description: "Champs métier : nom, email, téléphone",
                  },
                ]
              : [
                  {
                    ref: "profil",
                    kind: "model",
                    label: "Profil",
                    description: "Saha: anarana, mailaka",
                  },
                  {
                    ref: "fanaraha-maso",
                    kind: "model",
                    label: "Fanaraha-maso",
                    description: "Saha: anarana, mailaka, fanazavana",
                  },
                ],
          decisions: [
            ...(base.framing.decisions as unknown[]),
            variant.lang === "fr"
              ? { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" }
              : {
                  kind: "set_model_ownership",
                  modelRef: "fanaraha-maso",
                  ownershipPolicy: "shared",
                },
          ],
          criteria: {
            ...base.framing.criteria,
            requiredCapabilities:
              variant.lang === "fr" ? ["messages", "modelForm", "data"] : ["messages"],
          },
          openQuestions: [],
        },
      };
      requests = [];
      handler = respond(evolved, 70, 40, 30);
      const proposed = await answerProjectCreationQuestion(
        pgProjectFramingDependencies(runtime),
        fixture.actor,
        {
          sessionId: fixture.sessionId,
          expectedRevision: framed.revision.revisionNumber,
          questionId: "q1",
          answer: variant.answer,
        },
      );
      expect(requests).toHaveLength(1);
      expect(proposed.revision.revisionNumber).toBe(framed.revision.revisionNumber + 1);
      expect(proposed.framing.openQuestions).toEqual([]);
      expect(proposed.framing.resourceIntents.map((intent) => intent.ref)).toContain(
        variant.lang === "fr" ? "demandes" : "fanaraha-maso",
      );
      expect(proposed.brief.objective).toContain(variant.lang === "fr" ? "email" : "mailaka");
      expect(
        proposed.changes.some(
          (change) =>
            change.kind === "resource_intent" &&
            change.action === "added" &&
            change.path.includes(variant.lang === "fr" ? "demandes" : "fanaraha-maso"),
        ),
      ).toBe(true);
      expect(
        proposed.changes.some(
          (change) => change.kind === "intentions" && change.action === "updated",
        ),
      ).toBe(true);
      expect(
        proposed.changes.some(
          (change) => change.kind === "brief" && change.path === "brief.objective",
        ),
      ).toBe(true);
      expect(
        proposed.changes.some(
          (change) =>
            change.kind === "resource_intent" &&
            change.path === "framing.resourceIntents.model:profil" &&
            change.action === "updated",
        ),
      ).toBe(true);
      expect(
        proposed.changes.some(
          (change) =>
            change.kind === "resource_intent" &&
            change.path.includes(variant.lang === "fr" ? "demandes" : "fanaraha-maso") &&
            change.action === "added",
        ),
      ).toBe(true);
      expect(
        proposed.framing.decisions.find(
          (decision) => decision.kind === "set_model_ownership" && decision.modelRef === "profil",
        ),
      ).toMatchObject({ ownershipPolicy: "shared" });
      const storedRow = (
        await owner.query<{
          provenance: { changes?: unknown[]; origin?: string };
          parent_revision_id: string | null;
          ai: { totalTokens?: number };
        }>(
          "SELECT provenance, parent_revision_id, ai FROM project_creation_revisions WHERE organization_id=$1 AND id=$2",
          [fixture.org, proposed.revision.id],
        )
      ).rows[0]!;
      expect(storedRow.parent_revision_id).toBe(framed.revision.id);
      expect(storedRow.provenance.origin).toBe("free_text_answer");
      expect(Array.isArray(storedRow.provenance.changes)).toBe(true);
      expect(storedRow.ai.totalTokens).toBe(70);
      const confirmed = await confirmProjectCreationRevision(
        pgProjectFramingDependencies(runtime),
        fixture.actor,
        {
          sessionId: fixture.sessionId,
          revisionId: proposed.revision.id,
          expectedRevision: proposed.revision.revisionNumber,
        },
      );
      expect(confirmed.revision.status).toBe("confirmed");
    }
  });

  it("applique le cycle de vie : première révision unique, recadrage CAS, unsupported refusé et partial accepté", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "lifecycle-d3",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const deps = pgProjectFramingDependencies(runtime);
    const firstFramed = await frameOnly(fixture, framingOutput());
    expect(firstFramed.revision.revisionNumber).toBe(1);
    requests = [];
    await expect(
      frameProjectBrief(deps, fixture.actor, {
        sessionId: fixture.sessionId,
        request: "Nouvelle demande sans révision attendue",
        target: fixture.target,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(requests).toHaveLength(0);
    const firstConfirmed = await confirmProjectCreationRevision(deps, fixture.actor, {
      sessionId: fixture.sessionId,
      revisionId: firstFramed.revision.id,
      expectedRevision: 1,
    });
    expect(firstConfirmed.revision.status).toBe("confirmed");

    requests = [];
    await expect(
      frameProjectBrief(deps, fixture.actor, {
        sessionId: fixture.sessionId,
        request: "Recadrage avec mauvaise révision",
        target: fixture.target,
        expectedRevision: 99,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(requests).toHaveLength(0);

    const reframeDraft = {
      brief: {
        ...framingOutput().brief,
        objective: "Objectif recadré avec suivi des demandes",
      },
      framing: {
        ...framingOutput().framing,
        intentions: [
          ...(framingOutput().framing.intentions as string[]),
          "Suivre les demandes avec un champ priorité",
        ],
        resourceIntents: [
          { ref: "connaissances", kind: "model", label: "Connaissances" },
          { ref: "demandes", kind: "model", label: "Demandes", description: "Champ priorité" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "connaissances", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
        ],
      },
    };
    requests = [];
    handler = respond(reframeDraft, 80, 50, 30);
    const reframed = await frameProjectBrief(deps, fixture.actor, {
      sessionId: fixture.sessionId,
      request: "Recadrer le périmètre avec le suivi des demandes",
      target: fixture.target,
      expectedRevision: 1,
    });
    expect(requests).toHaveLength(1);
    expect(reframed.revision.revisionNumber).toBe(2);
    expect(reframed.revision.status).toBe("proposed");
    expect(reframed.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "brief",
          path: "brief.objective",
          previouslyConfirmed: true,
        }),
        expect.objectContaining({
          kind: "resource_intent",
          action: "added",
          path: "framing.resourceIntents.model:demandes",
          previouslyConfirmed: true,
        }),
        expect.objectContaining({
          kind: "decision",
          action: "added",
          path: "framing.decisions.ownership:demandes",
          previouslyConfirmed: true,
        }),
      ]),
    );
    expect(
      reframed.changes.some(
        (change) => change.path === "framing.decisions.ownership:connaissances",
      ),
    ).toBe(false);
    const historyRows = (
      await owner.query<{
        revision_number: number;
        status: string;
        parent_revision_id: string | null;
        provenance: { origin?: string };
      }>(
        "SELECT revision_number, status, parent_revision_id, provenance FROM project_creation_revisions WHERE organization_id=$1 AND session_id=$2 ORDER BY revision_number",
        [fixture.org, fixture.sessionId],
      )
    ).rows;
    expect(historyRows).toHaveLength(2);
    expect(historyRows[0]).toMatchObject({ revision_number: 1, status: "superseded" });
    expect(historyRows[1]).toMatchObject({
      revision_number: 2,
      status: "proposed",
      parent_revision_id: firstFramed.revision.id,
      provenance: { origin: "reframing" },
    });
    const staleGeneration = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: firstFramed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "lifecycle-d3",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(staleGeneration.status).toBe("blocked");
    expect(staleGeneration.diagnostics.map((d) => d.code)).toContain("confirmed_revision_required");

    const unsupportedFixture = await makeFixture();
    const unsupported = await frameOnly(
      unsupportedFixture,
      framingOutput({
        capabilities: ["assistant"],
        feasibility: "unsupported",
        orientations: [],
        unsupportedPromises: [{ requested: "Blockchain", reason: "Hors socle ONIR-CMS" }],
        resourceIntents: [],
        decisions: [],
      }),
    );
    const unsupportedConfirm = confirmProjectCreationRevision(
      pgProjectFramingDependencies(runtime),
      unsupportedFixture.actor,
      {
        sessionId: unsupportedFixture.sessionId,
        revisionId: unsupported.revision.id,
        expectedRevision: unsupported.revision.revisionNumber,
      },
    );
    await expect(unsupportedConfirm).rejects.toBeInstanceOf(ValidationError);
    await owner.query(
      "UPDATE project_creation_revisions SET status='confirmed', confirmed_at=now() WHERE organization_id=$1 AND id=$2",
      [unsupportedFixture.org, unsupported.revision.id],
    );
    requests = [];
    const unsupportedGeneration = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      unsupportedFixture.actor,
      {
        sessionId: unsupportedFixture.sessionId,
        revisionId: unsupported.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "unsupported-d3",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(unsupportedGeneration.status).toBe("blocked");
    expect(unsupportedGeneration.diagnostics.map((d) => d.code)).toContain("framing_refused");
    expect(requests).toHaveLength(0);

    const partialFixture = await makeFixture();
    await seedTemplate({
      key: "partial-d3",
      org: partialFixture.org,
      assignedTo: partialFixture.org,
      extra: {
        capabilities: ["messages"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const partialFramed = await frameOnly(
      partialFixture,
      framingOutput({
        capabilities: ["assistant"],
        feasibility: "partial",
        unsupportedPromises: [{ requested: "Paiement en ligne", reason: "Hors socle" }],
        resourceIntents: [],
        decisions: [],
      }),
    );
    await expect(
      confirmProjectCreationRevision(pgProjectFramingDependencies(runtime), partialFixture.actor, {
        sessionId: partialFixture.sessionId,
        revisionId: partialFramed.revision.id,
        expectedRevision: partialFramed.revision.revisionNumber,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      confirmProjectCreationRevision(pgProjectFramingDependencies(runtime), partialFixture.actor, {
        sessionId: partialFixture.sessionId,
        revisionId: partialFramed.revision.id,
        expectedRevision: partialFramed.revision.revisionNumber,
        acceptedDeferred: ["Autre fonctionnalité"],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    const partialConfirmed = await confirmProjectCreationRevision(
      pgProjectFramingDependencies(runtime),
      partialFixture.actor,
      {
        sessionId: partialFixture.sessionId,
        revisionId: partialFramed.revision.id,
        expectedRevision: partialFramed.revision.revisionNumber,
        acceptedDeferred: ["Paiement en ligne"],
      },
    );
    expect(partialConfirmed.acceptedDeferred).toEqual([
      { requested: "Paiement en ligne", reason: "Hors socle" },
    ]);
    expect(partialConfirmed.status).toBe("ready");
    requests = [];
    handler = respond(draftOutput({ models: [], sources: [] }), 70, 40, 30);
    const partialGenerated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      partialFixture.actor,
      {
        sessionId: partialFixture.sessionId,
        revisionId: partialConfirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "partial-d3",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(partialGenerated.status, JSON.stringify(partialGenerated.diagnostics)).toBe(
      "spec_valid",
    );
    expect(partialGenerated.coverage.warnings).toEqual([
      {
        code: "deferred_feature_accepted",
        path: "/coverage/deferredFeatures/0:Paiement en ligne",
      },
    ]);

    const unacceptedPartial = await makeFixture();
    const unacceptedFramed = await frameOnly(
      unacceptedPartial,
      framingOutput({
        capabilities: ["assistant"],
        feasibility: "partial",
        unsupportedPromises: [{ requested: "Paiement en ligne", reason: "Hors socle" }],
        resourceIntents: [],
        decisions: [],
      }),
    );
    await owner.query(
      "UPDATE project_creation_revisions SET status='confirmed', confirmed_at=now() WHERE organization_id=$1 AND id=$2",
      [unacceptedPartial.org, unacceptedFramed.revision.id],
    );
    requests = [];
    const unacceptedGeneration = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      unacceptedPartial.actor,
      {
        sessionId: unacceptedPartial.sessionId,
        revisionId: unacceptedFramed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "partial-d3",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(unacceptedGeneration.status).toBe("blocked");
    expect(unacceptedGeneration.diagnostics.map((d) => d.code)).toContain(
      "deferred_features_not_accepted",
    );
    expect(requests).toHaveLength(0);
  });

  it("applique le CAS sur deux recadrages concurrents avec la même expectedRevision", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "reframe-cas",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const deps = pgProjectFramingDependencies(runtime);
    const first = await frameOnly(fixture, framingOutput());
    await confirmProjectCreationRevision(deps, fixture.actor, {
      sessionId: fixture.sessionId,
      revisionId: first.revision.id,
      expectedRevision: first.revision.revisionNumber,
    });
    requests = [];
    let calls = 0;
    let bothEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      bothEntered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    handler = async (_body, res) => {
      calls += 1;
      if (calls === 2) bothEntered();
      await gate;
      json(res, 200, {
        choices: [
          {
            message: { content: JSON.stringify(framingOutput()), finish_reason: "stop" },
          },
        ],
        usage: { prompt_tokens: 30, completion_tokens: 30, total_tokens: 60 },
      });
    };
    const pending = Promise.allSettled([
      frameProjectBrief(deps, fixture.actor, {
        sessionId: fixture.sessionId,
        request: "Recadrage concurrent A",
        target: fixture.target,
        expectedRevision: 1,
      }),
      frameProjectBrief(deps, fixture.actor, {
        sessionId: fixture.sessionId,
        request: "Recadrage concurrent B",
        target: fixture.target,
        expectedRevision: 1,
      }),
    ]);
    await entered;
    release();
    const results = await pending;
    expect(calls).toBe(2);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === "rejected")
      expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    const rows = (
      await owner.query<{ revision_number: number; status: string }>(
        "SELECT revision_number, status FROM project_creation_revisions WHERE organization_id=$1 AND session_id=$2 ORDER BY revision_number",
        [fixture.org, fixture.sessionId],
      )
    ).rows;
    expect(rows).toEqual([
      { revision_number: 1, status: "superseded" },
      { revision_number: 2, status: "proposed" },
    ]);
    expect(calls).toBe(2);
  });

  it("ne présente jamais un résultat D3 obsolète comme courant lorsqu'une révision change pendant l'IA", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "d3-race-current",
      org: fixture.org,
      assignedTo: fixture.org,
      extra: {
        capabilities: ["messages", "knowledge"],
        identificationModes: ["internal"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    const deps = pgProjectFramingDependencies(runtime);
    const framed = await frameOnly(fixture, framingOutput());
    const confirmed = await confirmProjectCreationRevision(deps, fixture.actor, {
      sessionId: fixture.sessionId,
      revisionId: framed.revision.id,
      expectedRevision: framed.revision.revisionNumber,
    });
    requests = [];
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const payload = (content: unknown, total: number) =>
      JSON.stringify({
        choices: [
          {
            message: { content: JSON.stringify(content), finish_reason: "stop" },
          },
        ],
        usage: { prompt_tokens: total / 2, completion_tokens: total / 2, total_tokens: total },
      });
    handler = async (body, res) => {
      const messages = body.messages as { content: string }[];
      const content = messages.map((message) => message.content).join("\n");
      if (content.includes('"selectedTemplate"')) {
        entered();
        await gate;
        json(res, 200, payload(draftOutput(), 90));
        return;
      }
      json(res, 200, payload(framingOutput(), 50));
    };
    const pending = generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "d3-race-current",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    await started;
    const recadrage = await frameProjectBrief(deps, fixture.actor, {
      sessionId: fixture.sessionId,
      request: "Recadrer pendant la génération D3",
      target: fixture.target,
      expectedRevision: confirmed.revision.revisionNumber,
    });
    expect(recadrage.revision.revisionNumber).toBe(2);
    expect(recadrage.revision.status).toBe("proposed");
    release();
    const result = await pending;
    expect(result.status).toBe("blocked");
    expect(result.revision).toMatchObject({
      id: confirmed.revision.id,
      revisionNumber: 1,
      current: false,
    });
    expect(result.diagnostics.map((d) => d.code)).toContain("revision_not_current");
    expect(result.bundle).not.toBeNull();
    expect(requests).toHaveLength(2);
  });

  it("vérifie exactement chaque décision et ressource confirmée sans contrôle global hasOwner", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      key: "multi-owner-d3",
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
        criteria: { identificationMode: "registered", requiredCapabilities: ["messages"] },
        capabilities: ["assistant", "registered_users"],
        resourceIntents: [
          { ref: "profil", kind: "model", label: "Profil" },
          { ref: "produits", kind: "model", label: "Produits" },
          { ref: "commandes", kind: "model", label: "Commandes" },
        ],
        decisions: [
          { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
          { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: false },
          { kind: "set_profile_model", modelRef: "profil" },
          { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "commandes", ownershipPolicy: "owner" },
        ],
      }),
    );
    handler = respond(
      draftOutput({
        project: {
          label: "Multi propriété synthétique",
          privacy: { titre: "Confidentialité", texte: "Texte synthétique.", lien: "" },
        },
        models: [
          {
            key: "profil",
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
            key: "produits",
            label: "Produits",
            description: "Produits synthétiques",
            intent: "Présenter les produits",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "nom" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
          {
            key: "commandes",
            label: "Commandes",
            description: "Commandes synthétiques",
            intent: "Collecter des commandes",
            fields: [{ name: "reference", label: "Référence", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{reference}}",
            instructions: "",
            ownershipPolicy: "owner",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "reference" }],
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
            fieldUsage: { nom: "context_and_source" },
          },
          {
            modelKey: "commandes",
            enabled: true,
            mode: "all",
            fieldUsage: { reference: "context" },
          },
        ],
      }),
      120,
      80,
      40,
    );
    const valid = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      generationInput(fixture, "multi-owner-d3"),
    );
    expect(valid.status, JSON.stringify(valid.diagnostics)).toBe("spec_valid");
    const validSpec = valid.bundle?.spec;
    expect(validSpec?.project.registration).toEqual({
      kind: "explicit",
      approvalRequired: true,
      twoFactorRequired: false,
      profileModelRef: "profil",
    });
    expect(validSpec?.dependencies.models.find((m) => m.ref === "produits")?.ownershipPolicy).toBe(
      "shared",
    );
    expect(validSpec?.dependencies.models.find((m) => m.ref === "commandes")?.ownershipPolicy).toBe(
      "owner",
    );

    const mismatchFixture = await makeFixture();
    await seedTemplate({
      key: "mismatch-d3",
      org: mismatchFixture.org,
      assignedTo: mismatchFixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme"],
        identificationModes: ["registered"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      mismatchFixture,
      framingOutput({
        criteria: { identificationMode: "registered", requiredCapabilities: ["messages"] },
        capabilities: ["assistant", "registered_users"],
        resourceIntents: [
          { ref: "profil", kind: "model", label: "Profil" },
          { ref: "produits", kind: "model", label: "Produits" },
        ],
        decisions: [
          { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
          { kind: "set_registration_policy", approvalRequired: false, twoFactorRequired: false },
          { kind: "set_profile_model", modelRef: "profil" },
          { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
        ],
      }),
    );
    handler = respond(
      draftOutput({
        project: {
          label: "Contradiction synthétique",
          privacy: { titre: "Confidentialité", texte: "Texte synthétique.", lien: "" },
        },
        models: [
          {
            key: "profil",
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
            key: "produits",
            label: "Produits",
            description: "Produits synthétiques",
            intent: "Présenter les produits",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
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
            modelKey: "produits",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source" },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const blocked = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      mismatchFixture.actor,
      generationInput(mismatchFixture, "mismatch-d3"),
    );
    expect(blocked.status).toBe("blocked");
    expect(blocked.specValid).toBe(true);
    expect(blocked.bundle).not.toBeNull();
    expect(
      blocked.coverage.blocking.some((gap) => gap.code === "decision_ownership_contradiction"),
    ).toBe(true);
    expect(
      blocked.coverage.blocking.some((gap) => gap.code === "decision_spec_ownership_mismatch"),
    ).toBe(true);
    expect(
      blocked.bundle?.spec.dependencies.models.find((m) => m.ref === "produits")?.ownershipPolicy,
    ).toBe("owner");
    const missingFixture = await makeFixture();
    await seedTemplate({
      key: "missing-target-d3",
      org: missingFixture.org,
      assignedTo: missingFixture.org,
      extra: {
        capabilities: ["messages", "modelForm", "theme"],
        identificationModes: ["registered"],
        recommendation: { scope: "generalist", orientations: ["assistant"] },
      },
    });
    await frame(
      missingFixture,
      framingOutput({
        criteria: { identificationMode: "registered", requiredCapabilities: ["messages"] },
        capabilities: ["assistant", "registered_users"],
        resourceIntents: [
          { ref: "profil", kind: "model", label: "Profil" },
          { ref: "produits", kind: "model", label: "Produits" },
          { ref: "fantome", kind: "model", label: "Ressource non générée" },
          { ref: "vue-fantome", kind: "business_view", label: "Vue non générée" },
        ],
        decisions: [
          { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
          { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: false },
          { kind: "set_profile_model", modelRef: "profil" },
          { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "fantome", ownershipPolicy: "shared" },
        ],
      }),
    );
    handler = respond(
      draftOutput({
        project: {
          label: "Cible manquante synthétique",
          privacy: { titre: "Confidentialité", texte: "Texte synthétique.", lien: "" },
        },
        models: [
          {
            key: "profil",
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
            key: "produits",
            label: "Produits",
            description: "Produits synthétiques",
            intent: "Présenter les produits",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
            ownershipPolicy: "shared",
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
            modelKey: "produits",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source" },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const missing = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      missingFixture.actor,
      generationInput(missingFixture, "missing-target-d3"),
    );
    expect(missing.status).toBe("blocked");
    expect(missing.specValid).toBe(true);
    expect(missing.coverage.blocking.map((gap) => gap.code)).toEqual(
      expect.arrayContaining(["resource_intent_not_covered", "decision_model_target_missing"]),
    );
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
        resourceIntents: [{ ref: "produits", kind: "model", label: "Produits" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
        ],
      }),
    );
    handler = respond(
      draftOutput({
        project: { label: "Catalogue produits synthétique", mission: "hybrid" },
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
                  project: { label: "Catalogue produits synthétique", mission: "hybrid" },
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

  it("diffère les webhooks et notifications à confirmer sans lancer de génération", async () => {
    const f = await makeFixture();
    const deps = pgProjectFramingDependencies(runtime);
    requests = [];
    handler = respond(
      framingOutput({ capabilities: ["assistant", "webhooks", "notifications"] }),
      100,
      60,
      40,
    );
    const res = await frameProjectBrief(deps, f.actor, {
      sessionId: f.sessionId,
      request: "Assistant avec notifications et webhook",
      target: f.target,
    });
    expect(res.brief.requestedCapabilities).toEqual(["assistant"]);
    expect(res.framing.feasibility).toBe("partial");
    expect(res.framing.unsupportedPromises).toHaveLength(2);
    const input = {
      sessionId: f.sessionId,
      revisionId: res.revision.id,
      expectedRevision: res.revision.revisionNumber,
    };
    await expect(confirmProjectCreationRevision(deps, f.actor, input)).rejects.toThrow(
      "Acceptation",
    );
    const acceptedDeferred = res.framing.unsupportedPromises.map((p) => p.requested);
    await expect(
      confirmProjectCreationRevision(deps, f.actor, {
        ...input,
        acceptedDeferred: acceptedDeferred.slice(0, 1),
      }),
    ).rejects.toThrow("fonctionnalités");
    const confirmed = await confirmProjectCreationRevision(deps, f.actor, {
      ...input,
      acceptedDeferred,
    });
    expect(confirmed.acceptedDeferred).toEqual(res.framing.unsupportedPromises);
    expect(requests).toHaveLength(1);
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
        capabilities: ["assistant", "knowledge", "business_views"],
      }),
    );
    handler = respond(draftOutput(), 90, 50, 40);
    const deps = pgProjectSpecGenerationDependencies(runtime);
    deps.inventory.chatViewsEnabled = false;
    const denied = await generateProjectSpec(
      deps,
      fixture.actor,
      generationInput(fixture, "coverage-d3"),
    );
    expect(denied.diagnostics.map((d) => d.code)).toContain("bound_business_view_missing");
    expect(requests).toHaveLength(0);
    deps.inventory.chatViewsEnabled = true;
    const result = await generateProjectSpec(
      deps,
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
        { capability: "business_views", covered: false, reason: "bound_business_view_missing" },
      ]),
    );
    expect(result.coverage.blocking).toEqual(
      expect.arrayContaining([
        {
          code: "capability_not_covered",
          path: "/coverage/capabilities/business_views",
          blocking: true,
        },
      ]),
    );
    expect(result.diagnostics.map((d) => d.code)).toContain("capability_not_covered");
  });
});
