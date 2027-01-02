import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile as readFileRaw, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Actor, organizationOf } from "@/application/actor";
import { ConflictError } from "@/application/errors";
import { withFicheAccess } from "@/application/fiche-access-context";
import type { Session } from "@/application/ports/session-repository";
import {
  type BusinessViewScopeInput,
  loadBusinessViewCatalog,
} from "@/application/use-cases/business-views/catalog-loader";
import { createChatLink } from "@/application/use-cases/links/create-chat-link";
import { frameProjectBrief } from "@/application/use-cases/project-bundle/frame-project-brief";
import { generateProjectSpec } from "@/application/use-cases/project-bundle/generate-project-spec";
import { confirmProjectCreationRevision } from "@/application/use-cases/project-bundle/project-creation-revisions";
import { projectResourceRef } from "@/application/use-cases/project-bundle/project-framing-inventory";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import {
  answerProjectCreation,
  commitProjectCreation,
  composeProjectCreation,
  confirmProjectCreation,
  createProjectCreation,
  getProjectCreation,
  type ProjectCreationOrchestratorDependencies,
  resolveProjectCreation,
  selectProjectCreation,
} from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { readProjectHistory } from "@/application/use-cases/project-creation/project-history";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import { mimeByExtension, validateTemplateManifest } from "@/domain/entities/visual-template";
import { computeCreationReadiness } from "@/domain/project-bundle/creation-requirements";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { pgAiProviderModelRepository } from "@/infrastructure/db/ai-model-repository";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { pgAiUsageRepository } from "@/infrastructure/db/ai-usage-repository";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import { pgBusinessViewExecutor } from "@/infrastructure/db/business-views/readonly-executor";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { pgProjectCreationFlowStore } from "@/infrastructure/db/project-creation-flow-store";
import { appendJournalEvents } from "@/infrastructure/db/project-creation-journal";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { readProjectBundleExport } from "@/infrastructure/project-bundle/export-project-bundle";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { readFinalProjectArchive } from "@/infrastructure/project-bundle/project-archive";
import { pgProjectFramingDependencies } from "@/infrastructure/project-bundle/project-framing";
import { pgProjectSpecGenerationDependencies } from "@/infrastructure/project-bundle/project-spec-generation";
import { sealAiKey } from "@/lib/ai-crypto";
import {
  a2dmDraft,
  a2dmGalleryContract,
  a2dmSessionsViewContract,
  a2dmTemplateManifest,
} from "../helpers/project-a2dm";
import { functionalModel } from "../helpers/project-functional";
import {
  catalogManifest,
  ENTRY,
  importedRow,
  recommendation,
} from "../helpers/project-template-catalog";
import { ficheContract, viewContract } from "../helpers/project-views";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

const SECRET_API_KEY = "sk-r1-secret-provider-key";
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
const envKeys = [
  "AI_PROVIDER_KEY",
  "STORAGE_DRIVER",
  "MEDIA_DIR",
  "SESSION_SECRET",
  "LINK_TOKEN_KEY",
  "WEBHOOK_SECRET_KEY",
  "ONIR_BUSINESS_VIEW_CHAT",
  "ONIR_FICHE_OWNERSHIP",
  "RUNTIME_CACHE_ENABLED",
] as const;

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05_R1_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05_r1_test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw new Error("Base locale jetable onir_ui05_r1_test et ONIR_UI05_R1_ALLOW_RESET=1 requis");
  for (const key of envKeys) previous.set(key, process.env[key]);
  process.env.AI_PROVIDER_KEY = "e".repeat(64);
  process.env.STORAGE_DRIVER = "disk";
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.LINK_TOKEN_KEY = "a".repeat(64);
  process.env.WEBHOOK_SECRET_KEY = "b".repeat(64);
  process.env.ONIR_BUSINESS_VIEW_CHAT = "true";
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  process.env.RUNTIME_CACHE_ENABLED = "false";
  mediaDir = await mkdtemp(join(tmpdir(), "onir-r1-"));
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
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 8 });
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
      choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }],
      usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total },
    });
}

type Fixture = {
  org: string;
  actor: Actor;
  session: Session;
  providerId: string;
  model: string;
  target: { organizationId: string; aiProviderId: string; aiModel: string; aiClusterId: null };
  sessionId: string;
};
async function makeFixture(): Promise<Fixture> {
  const org = await makeOrganization(owner, `R1 org ${randomUUID()}`);
  const userId = await makeUser(owner, `${randomUUID()}@r1.test`);
  await addMembership(owner, org, userId, "admin");
  const actor: Actor = { id: userId, organizationId: org, role: "admin", isSuperAdmin: false };
  const tokenHash = randomBytes(32).toString("hex");
  const sessionRow = (
    await owner.query<{ id: string }>(
      "INSERT INTO sessions(token_hash,user_id,active_organization_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
      [tokenHash, userId, org],
    )
  ).rows[0]!;
  const session: Session = {
    id: sessionRow.id,
    tokenHash,
    userId,
    activeOrganizationId: org,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    createdAt: new Date().toISOString(),
  };
  const sealed = sealAiKey(SECRET_API_KEY);
  const provider = (
    await owner.query<{ id: string }>(
      `INSERT INTO ai_providers (organization_id,label,preset,dialect,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
       VALUES ($1,'R1 Provider','custom','openai',$2,$3,$4,$5,'hint') RETURNING id`,
      [org, endpoint, sealed.ciphertext, sealed.iv, sealed.tag],
    )
  ).rows[0]!;
  const model = "r1-model";
  await owner.query(
    `INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label,source)
     VALUES ($1,$2,$3,'R1 Model','manual')`,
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
    session,
    providerId: provider.id,
    model,
    target: { organizationId: org, aiProviderId: provider.id, aiModel: model, aiClusterId: null },
    sessionId: randomUUID(),
  };
}

async function seedTemplate(options: {
  org: string;
  key: string;
  capabilities?: string[];
  identificationModes?: string[];
  contracts?: unknown[];
  params?: unknown[];
  imageParam?: boolean;
  widget?: boolean;
}): Promise<{ templateId: string; versionId: string }> {
  const baseUi = catalogManifest(options.key).ui;
  const extra: Record<string, unknown> = {
    capabilities: options.capabilities ?? ["messages", "knowledge"],
    ...(options.params === undefined ? {} : { params: options.params }),
    ...(options.imageParam
      ? { params: [{ key: "product_image", label: "Photo", type: "image", default: "" }] }
      : {}),
    identificationModes: options.identificationModes ?? ["internal"],
    recommendation: { ...recommendation },
    ...(options.widget === true
      ? {
          ui: {
            ...baseUi,
            widget: {
              entry: "index.js",
              element: "r1-widget",
              integrity: `sha256-${createHash("sha256").update(ENTRY).digest("base64")}`,
              display: {
                defaultPosition: "bottom-right",
                allowedPositions: ["bottom-right", "bottom-left"],
                closedSize: { width: 64, height: 64 },
                openSize: { width: 420, height: 680 },
                maxSize: { width: 520, height: 760 },
              },
            },
          },
        }
      : {}),
    ...(options.contracts === undefined
      ? { data: undefined }
      : { data: { contracts: options.contracts } }),
  };
  const raw = catalogManifest(options.key, extra);
  const row = importedRow(options.key, {}, extra);
  const template = (
    await owner.query<{ id: string }>(
      "INSERT INTO visual_templates(key,name,owner_organization_id,disabled_at) VALUES($1,$2,NULL,NULL) RETURNING id",
      [options.key, row.name],
    )
  ).rows[0]!;
  const version = (
    await owner.query<{ id: string }>(
      `INSERT INTO visual_template_versions(template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status,disabled_at)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,DEFAULT,NULL) RETURNING id`,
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
    [options.org, template.id],
  );
  for (const [path, bytes, contentType] of [
    [
      "onirtech.template.json",
      Buffer.from(JSON.stringify(raw)),
      mimeByExtension("onirtech.template.json"),
    ],
    ["index.js", Buffer.from(ENTRY), mimeByExtension("index.js")],
  ] as [string, Buffer, string][]) {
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
  return { templateId: template.id, versionId: version.id };
}

function framingOutput(
  input: {
    capabilities?: string[];
    identificationMode?: string;
    resourceIntents?: unknown[];
    decisions?: unknown[];
    requiredContracts?: unknown[];
  } = {},
) {
  return {
    brief: {
      briefVersion: 1,
      name: "Projet synthétique R1",
      objective: "Répondre aux besoins synthétiques R1",
      audience: "Équipe synthétique",
      orientation: "assistant",
      requestedCapabilities: input.capabilities ?? ["assistant", "knowledge"],
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: ["assistant"],
      intentions: ["Obtenir un projet synthétique conforme"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: input.identificationMode ?? "internal",
        requiredCapabilities: ["messages"],
        requiredContracts: input.requiredContracts ?? [],
      },
      resourceIntents: input.resourceIntents ?? [
        { ref: "connaissances", kind: "model", label: "Connaissances" },
      ],
      decisions: input.decisions ?? [
        { kind: "set_model_ownership", modelRef: "connaissances", ownershipPolicy: "shared" },
      ],
    },
  };
}

function draftOutput(
  input: {
    models?: unknown[];
    reuse?: unknown[];
    sources?: unknown[];
    views?: unknown[];
    ficheBindings?: unknown[];
    project?: Record<string, unknown>;
  } = {},
) {
  const baseProject = {
    label: "Projet synthétique R1",
    mission: "hybrid",
    behaviorMode: "guided",
    collectionMode: "ai",
    systemPrompt: "Réponds de manière synthétique et conforme.",
    simple: {
      role: "Assistant synthétique",
      objective: "Répondre aux demandes synthétiques",
      language: { mode: "auto" },
      tone: "neutre",
      guardrails: [],
      extraInstructions: "",
    },
    replyMaxTokens: 400,
    fallback: { enabled: true, intro: "Bonjour", questions: [], showCollectionForm: true },
    privacy: null,
    templateParams: {},
    ai: { mode: "preferred", preset: "custom", model: "r1-model", required: false },
  };
  return {
    metadata: { name: "projet-r1", description: "Projet synthétique R1", language: "fr" },
    project: { ...baseProject, ...(input.project ?? {}) },
    models: input.models ?? [],
    sources: input.sources ?? [],
    views: input.views ?? [],
    ficheBindings: input.ficheBindings ?? [],
    ...(input.reuse === undefined ? {} : { reuse: input.reuse }),
  };
}

async function frameAndConfirm(fixture: Fixture, framing: unknown) {
  requests = [];
  handler = respond(framing, 90, 50, 40);
  const deps = pgProjectFramingDependencies(runtime);
  const framed = await frameProjectBrief(deps, fixture.actor, {
    sessionId: fixture.sessionId,
    request: "Projet synthétique R1",
    target: fixture.target,
  });
  const confirmed = await confirmProjectCreationRevision(deps, fixture.actor, {
    sessionId: fixture.sessionId,
    revisionId: framed.revision.id,
    expectedRevision: framed.revision.revisionNumber,
  });
  return confirmed;
}

async function commitGenerated(
  fixture: Fixture,
  bundle: unknown,
  supplied = new Map<string, Buffer>(),
  destination?: string,
) {
  const deps = projectPreviewDependencies(true, runtime);
  const sign = async (planHash: string) =>
    issueProjectPlanReceipt(sessionSecret(), {
      actor: fixture.actor,
      sessionId: fixture.session.id,
      planHash,
    });
  const first = await resolveProjectFinalPlan(
    deps,
    fixture.actor,
    fixture.session.id,
    JSON.stringify({ bundle, choices: [] }),
    supplied,
    sign,
  );
  if (!first.ok) throw new Error(`Initial: ${JSON.stringify(first.issues)}`);
  const choices = first.draft.decisions.flatMap((decision) =>
    decision.state === "choice_required"
      ? decision.allowedActions.map((action) => ({ key: decision.key, action }))
      : [],
  );
  const body = { bundle, basisHash: first.draft.basisHash, choices };
  const review = await resolveProjectFinalPlan(
    deps,
    fixture.actor,
    fixture.session.id,
    JSON.stringify(body),
    supplied,
    sign,
  );
  if (!review.ok || review.plan.status !== "confirmation_required")
    throw new Error(`Review: ${JSON.stringify(review.ok ? review.plan : review.issues)}`);
  const confirmed = await resolveProjectFinalPlan(
    deps,
    fixture.actor,
    fixture.session.id,
    JSON.stringify({ ...body, confirmPlanHash: review.plan.planHash }),
    supplied,
    sign,
  );
  if (
    !confirmed.ok ||
    (confirmed.plan.status !== "ready" && confirmed.plan.status !== "confirmed_requires_secrets")
  )
    throw new Error(
      `Confirmed: ${JSON.stringify(confirmed.ok ? confirmed.plan : confirmed.issues)}`,
    );
  const rawInput = {
    bundle,
    choices,
    basisHash: first.draft.basisHash,
    planHash: review.plan.planHash,
    confirmation: confirmed.plan.confirmation,
    idempotencyKey: randomUUID(),
    secretValues: confirmed.plan.requiredSecretRefs.map((ref, i) => ({
      ref,
      value: destination ?? `r1-secret-${i}`,
    })),
  };
  const result = await commitFinalProjectPlan(runtime, fixture.actor, fixture.session, rawInput, {
    route: "bundle_import",
    supplied,
  });
  return { first, review, confirmed, rawInput, result };
}

function orchestratorDependencies(
  failAfterCompletion = false,
): ProjectCreationOrchestratorDependencies {
  const flows = pgProjectCreationFlowStore(runtime);
  return {
    flows,
    framing: pgProjectFramingDependencies(runtime),
    generation: pgProjectSpecGenerationDependencies(runtime),
    preview: projectPreviewDependencies(true, runtime),
    signPlanReceipt: async (actor, authSessionId, planHash) =>
      issueProjectPlanReceipt(sessionSecret(), { actor, sessionId: authSessionId, planHash }),
    commit: async ({ actor, session, rawInput, options }) => {
      const result = await commitFinalProjectPlan(runtime, actor, session, rawInput, {
        route: options.route,
        revalidateCommit: (client, current) =>
          flows.revalidateCommitFacts(client, { ...options.facts, actorId: current.id }),
        completeCommit: async (client, current, projectId) => {
          await flows.completeCommit(client, { ...options.facts, actorId: current.id }, projectId);
          if (failAfterCompletion)
            throw new Error("Injected transaction failure after flow completion");
        },
      });
      return {
        projectId: result.projectId,
        planHash: result.planHash,
        warnings: result.warnings,
        replayed: result.replayed,
      };
    },
  };
}

async function resolveAllChoices(
  deps: ReturnType<typeof orchestratorDependencies>,
  fixture: Fixture,
  flowId: string,
) {
  const current = await getProjectCreation(deps, fixture.actor, flowId, fixture.session.id);
  let state = await resolveProjectCreation(deps, fixture.actor, fixture.session, flowId, {
    expectedState: current.stateToken,
    choices: [],
  });
  for (let round = 0; round < 5 && state.plan?.status === "choices_required"; round += 1) {
    // A single possible permission or exposure still needs explicit review.
    expect(state.plan.choices.length).toBeGreaterThan(0);
    const actions = state.plan.choices.flatMap((choice) =>
      choice.options.map((option) => option.action),
    );
    for (const action of ["reuse_template", "inherit_response_route", "preserve_legacy_sources"])
      expect(actions).not.toContain(action);
    const choices = state.plan.choices.map((choice) => ({
      key: choice.key,
      action: choice.options[0]!.action,
    }));
    state = await resolveProjectCreation(deps, fixture.actor, fixture.session, flowId, {
      expectedState: state.stateToken,
      choices,
    });
  }
  return state;
}

describe("R1 — moteur de composition de bout en bout", () => {
  it("S2 — assistant d'entreprise : réutilise un modèle existant sans doublon et conserve ses données", async () => {
    const fixture = await makeFixture();
    await seedTemplate({ org: fixture.org, key: "r1-s2-template" });
    const sourceModel = await pgFicheCollecteRepository(owner, { bypassCache: true }).create(
      fixture.org,
      {
        key: `connaissances-${randomUUID().slice(0, 8)}`,
        label: "Base interne R1",
        description: "Connaissances internes existantes",
        intent: "Répondre avec les connaissances internes",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "INSTRUCTIONS_NATIVES_A_CONSERVER",
        ownershipPolicy: "shared",
      },
      null,
    );
    await pgFicheCollecteRepository(owner, { bypassCache: true }).setRetrieval(
      fixture.org,
      sourceModel.id,
      functionalModel().retrieval!,
    );
    const sourceCurrent = (await pgFicheCollecteRepository(owner, { bypassCache: true }).findById(
      fixture.org,
      sourceModel.id,
    ))!;
    const existingFiche = await pgFicheRepository(owner).create(fixture.org, {
      conversationId: null,
      appUserId: null,
      createdBy: null,
      ficheCollecteId: sourceModel.id,
      ficheKey: sourceCurrent.key,
      scopeMode: "global",
      data: { nom: "Produit existant", prix: 12, description: "Donnée existante" },
    });
    const inventory = await import(
      "@/application/use-cases/project-bundle/project-framing-inventory"
    ).then((module) => module);
    const modelRef = inventory.projectResourceRef(fixture.org, "model", sourceModel.id);
    const confirmed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant", "knowledge"],
        resourceIntents: [{ ref: "base-interne", kind: "model", label: "Base interne" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "base-interne", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        project: {
          ai: { mode: "preferred", preset: "custom", model: "r1-model", required: false },
        },
        reuse: [{ resourceRef: modelRef, kind: "model", key: "base-interne" }],
        sources: [
          {
            modelKey: "base-interne",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source", prix: "context", description: "excluded" },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        useExistingResources: true,
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r1-s2-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    expect(generated.bundle?.spec.dependencies.models.map((m) => m.ref)).toContain(sourceModel.key);
    const committed = await commitGenerated(fixture, generated.bundle);
    expect(committed.result.projectId).toBeTruthy();
    expect(committed.result.replayed).toBe(false);
    const models = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(fixture.org);
    expect(models.filter((model) => model.key === sourceModel.key)).toHaveLength(1);
    const fiches = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM fiches WHERE organization_id=$1 AND fiche_collecte_id=$2",
      [fixture.org, sourceModel.id],
    );
    expect(fiches.rows[0]?.n).toBe(1);
    const preserved = await pgFicheRepository(owner).findById(fixture.org, existingFiche.id);
    expect(preserved?.data).toMatchObject({ nom: "Produit existant", prix: 12 });
    const instructions = (
      await owner.query<{ instructions: string }>(
        "SELECT instructions FROM fiche_collectes WHERE organization_id=$1 AND id=$2",
        [fixture.org, sourceModel.id],
      )
    ).rows[0];
    expect(instructions?.instructions).toBe("INSTRUCTIONS_NATIVES_A_CONSERVER");
    expect(organizationOf(fixture.actor)).toBe(fixture.org);
  });
  it("S1 — boutique : réutilise Produits, crée Commandes owner et profil registered sans doublon", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      org: fixture.org,
      key: "r1-s1-template",
      capabilities: ["messages", "modelForm", "data", "theme"],
      identificationModes: ["registered", "anonymous", "internal"],
      contracts: [ficheContract()],
    });
    const productSource = await pgFicheCollecteRepository(owner, { bypassCache: true }).create(
      fixture.org,
      {
        key: `produits-${randomUUID().slice(0, 8)}`,
        label: "Produits existants",
        description: "Catalogue produits existant",
        intent: "Lister les produits",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "INSTRUCTIONS_PRODUITS_NATIVES",
        ownershipPolicy: "shared",
      },
      null,
    );
    await pgFicheCollecteRepository(owner, { bypassCache: true }).setRetrieval(
      fixture.org,
      productSource.id,
      functionalModel().retrieval!,
    );
    const productRef = projectResourceRef(fixture.org, "model", productSource.id);
    const confirmed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant", "data_collection", "registered_users"],
        identificationMode: "registered",
        requiredContracts: [{ key: "products", version: 1, provider: "fiche_model" }],
        resourceIntents: [
          { ref: "produits", kind: "model", label: "Produits" },
          { ref: "commandes", kind: "model", label: "Commandes" },
          { ref: "profil", kind: "model", label: "Profil" },
        ],
        decisions: [
          { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
          { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: true },
          { kind: "set_profile_model", modelRef: "profil" },
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "commandes", ownershipPolicy: "owner" },
          { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        project: { collectionModelKeys: ["commandes"] },
        reuse: [{ resourceRef: productRef, kind: "model", key: "produits" }],
        models: [
          {
            key: "commandes",
            label: "Commandes",
            description: "Commandes privées synthétiques",
            intent: "Collecter les commandes",
            fields: [
              { name: "client", label: "Client", type: "text", required: true },
              { name: "quantite", label: "Quantité", type: "number", required: true },
              { name: "statut", label: "Statut", type: "text", required: false },
            ],
            statuses: [],
            renderTemplate: "{{client}} — {{quantite}}",
            instructions: "Ne jamais exposer les commandes privées.",
            ownershipPolicy: "owner",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "client" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
          {
            key: "profil",
            label: "Profil",
            description: "Profil synthétique",
            intent: "Profil utilisateur",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
            ownershipPolicy: "shared",
            role: "profile",
          },
        ],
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
            maxRows: 50,
          },
        ],
      }),
      110,
      70,
      40,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        useExistingResources: true,
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r1-s1-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const committed = await commitGenerated(fixture, generated.bundle);
    expect(committed.result.projectId).toBeTruthy();
    const models = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(fixture.org);
    expect(models.filter((model) => model.key === productSource.key)).toHaveLength(1);
    const commandes = models.find((model) => model.key === "commandes");
    expect(commandes?.ownershipPolicy).toBe("owner");
    const profil = models.find((model) => model.key === "profil");
    const profilRow = (
      await owner.query<{ ownership_policy: string; default_scope_mode: string }>(
        "SELECT ownership_policy, default_scope_mode FROM fiche_collectes WHERE organization_id=$1 AND key='profil'",
        [fixture.org],
      )
    ).rows[0];
    expect(profilRow).toEqual({ ownership_policy: "shared", default_scope_mode: "none" });
    const link = (
      await owner.query<Record<string, unknown>>("SELECT * FROM chat_links WHERE id=$1", [
        committed.result.projectId,
      ])
    ).rows[0]!;
    expect(link).toMatchObject({
      actif: false,
      identification_mode: "registered",
      registration_requires_approval: true,
      registration_two_factor_required: true,
    });
    expect(link.profile_model_id).toBe(profil?.id);
    const binding = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM template_fiche_data_bindings WHERE organization_id=$1 AND chat_link_id=$2",
        [fixture.org, committed.result.projectId],
      )
    ).rows[0];
    expect(binding).toBeTruthy();
    expect(String(binding?.contract_key)).toBe("products");
  });

  it("S3 — observabilité : modèles, statuts, vue DSL avec filtre dynamique, visualisation et binding", () =>
    salesScenario(false));
  it("L3 — le panier moyen remplace le total sans nouvel appel IA", () => salesScenario(true));
  async function salesScenario(aggregate: boolean) {
    const fixture = await makeFixture();
    await seedTemplate({
      org: fixture.org,
      key: "r1-s3-template",
      capabilities: ["messages", "data"],
      identificationModes: ["internal"],
      contracts: [viewContract()],
    });
    const confirmed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["business_views", "activity_monitoring"],
        requiredContracts: [{ key: "sales", version: 1, provider: "business_view" }],
        resourceIntents: [
          { ref: "clients", kind: "model", label: "Clients" },
          { ref: "ventes", kind: "model", label: "Ventes" },
          { ref: "ventes-view", kind: "business_view", label: "Vue ventes" },
        ],
        decisions: [
          { kind: "set_model_ownership", modelRef: "clients", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "ventes", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        models: [
          {
            key: "clients",
            label: "Clients",
            description: "Clients synthétiques",
            intent: "Référencer les clients",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "Clients synthétiques.",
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
            key: "ventes",
            label: "Ventes",
            description: "Ventes synthétiques",
            intent: "Suivre les ventes",
            fields: [
              { name: "nom", label: "Client", type: "text", required: true },
              { name: "montant", label: "Montant", type: "number", required: true },
              { name: "statut", label: "Statut", type: "text", required: true },
              {
                name: "client",
                label: "Fiche client",
                type: "fiche",
                ficheKey: "clients",
                required: false,
              },
            ],
            statuses: [
              {
                key: "payee",
                label: "Payée",
                order: 0,
                color: "#22c55e",
                isDefault: true,
                archivedAt: null,
              },
            ],
            renderTemplate: "{{nom}} — {{montant}}",
            instructions: "Données synthétiques de suivi.",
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
        views: [
          {
            key: "ventes-view",
            title: "Ventes par statut",
            question: "Quelles ventes pour le statut choisi ?",
            modelKey: "ventes",
            parameterContractVersion: 1,
            plan: {
              dslVersion: 1,
              kind: "plan",
              plan: {
                source: { modelId: "model:ventes" },
                where: [
                  {
                    kind: "compare",
                    op: "eq",
                    left: { kind: "field", field: "statut" },
                    right: { kind: "param", name: "statut" },
                  },
                ],
                ...(aggregate
                  ? {
                      groupBy: [{ kind: "field", field: "nom" }],
                      metrics: [
                        { alias: "montant", op: "sum", arg: { kind: "field", field: "montant" } },
                      ],
                    }
                  : {
                      select: [
                        { alias: "nom", expr: { kind: "field", field: "nom" } },
                        { alias: "montant", expr: { kind: "field", field: "montant" } },
                      ],
                    }),
                parameters: [
                  {
                    name: "statut",
                    type: "string",
                    label: "Statut",
                    required: false,
                    allowedSources: ["runtime"],
                  },
                ],
                orderBy: [{ target: "nom", direction: "asc" }],
                limit: 50,
              },
              testVariables: { statut: "payee" },
              runtimeDefaults: { statut: "payee" },
            },
            visualization: { version: 1, kind: "bar", x: "nom", y: "montant" },
            binding: {
              contractKey: "sales",
              surface: "page",
              attachment: {
                enabled: true,
                surfaces: ["page"],
                parameterBindings: [{ parameter: "statut", source: "runtime" }],
                runtimeDefaults: { statut: "payee" },
                exposedColumns: ["nom", "montant"],
                cacheTtlSeconds: 30,
              },
            },
          },
        ],
      }),
      120,
      80,
      40,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r1-s3-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const callsBeforeEdit = requests.length;
    const updated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r1-s3-template",
          version: "1.0.0",
          confirmed: true,
        },
        monitoringEdit: {
          sourceHash: generated.generationHash!,
          command: aggregate
            ? {
                kind: "metric",
                ref: "view-1",
                op: "avg",
                title: "Panier moyen",
                question: "Quel est le panier moyen par client ?",
              }
            : { kind: "default", ref: "view-1", key: "statut", value: "annulee" },
        },
      },
    );
    if (aggregate)
      expect(updated.bundle?.spec.businessViews[0]?.plan.plan.metrics?.[0]?.op).toBe("avg");
    else
      expect(updated.bundle?.spec.attachments[0]).toMatchObject({
        runtimeDefaults: { statut: "annulee" },
      });
    expect(updated.bundle?.spec.dependencies).toEqual(generated.bundle?.spec.dependencies);
    expect(requests).toHaveLength(callsBeforeEdit);
    const committed = await commitGenerated(fixture, aggregate ? updated.bundle : generated.bundle);
    const view = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM business_views WHERE organization_id=$1 AND title=$2",
        [fixture.org, aggregate ? "Panier moyen" : "Ventes par statut"],
      )
    ).rows[0]!;
    expect(view).toBeTruthy();
    expect(view.status).toBe("active");
    expect(String(view.compiled_sql).length).toBeGreaterThan(0);
    expect(JSON.stringify(view.plan)).toContain("statut");
    const attachment = (
      await owner.query<Record<string, unknown>>(
        "SELECT * FROM business_view_attachments WHERE organization_id=$1 AND chat_link_id=$2",
        [fixture.org, committed.result.projectId],
      )
    ).rows[0]!;
    expect(attachment).toMatchObject({ business_view_id: view.id, enabled: true });
    expect(
      (
        await owner.query(
          "SELECT 1 FROM template_business_view_bindings WHERE organization_id=$1 AND link_id=$2 AND attachment_id=$3",
          [fixture.org, committed.result.projectId, attachment.id],
        )
      ).rowCount,
    ).toBe(1);
    const linkedModels = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(
      fixture.org,
    );
    expect(linkedModels.filter((model) => model.key === "clients")).toHaveLength(1);
    const ventes = (
      await owner.query<{ id: string; statuses: unknown; fields: unknown }>(
        "SELECT id, statuses, fields FROM fiche_collectes WHERE organization_id=$1 AND key='ventes'",
        [fixture.org],
      )
    ).rows[0]!;
    expect(JSON.stringify(ventes.statuses)).toContain("payee");
    expect(JSON.stringify(ventes.fields)).toContain("clients");
    const fiche = await pgFicheRepository(owner).create(fixture.org, {
      conversationId: null,
      appUserId: null,
      createdBy: null,
      ficheCollecteId: ventes.id,
      ficheKey: "ventes",
      scopeMode: "global",
      data: { nom: "Client test", montant: 42, statut: "payee" },
    });
    if (aggregate)
      await pgFicheRepository(owner).create(fixture.org, {
        conversationId: null,
        appUserId: null,
        createdBy: null,
        ficheCollecteId: ventes.id,
        ficheKey: "ventes",
        scopeMode: "global",
        data: { nom: "Client test", montant: 58, statut: "payee" },
      });
    expect(fiche.data).toMatchObject({ nom: "Client test", montant: 42, statut: "payee" });
    const saved = await pgBusinessViewRepository(runtime).findById(fixture.org, String(view.id));
    if (!saved) throw new Error("Vue absente");
    const loaded = await loadBusinessViewCatalog(
      runtime,
      fixture.org,
      saved.scope as BusinessViewScopeInput,
    );
    const raw = saved.plan as Record<string, unknown>;
    const plan: BusinessViewPlan =
      raw.dslVersion === 1 && raw.kind === "plan"
        ? (saved.plan as BusinessViewPlan)
        : {
            dslVersion: 1,
            kind: "plan",
            plan: saved.plan as BusinessViewPlan["plan"],
            testVariables: saved.testVariables,
          };
    const run = async (statut: string) => {
      const compiled = compileBusinessViewPlan({
        plan,
        catalog: loaded.catalog,
        organizationId: fixture.org,
        parameterValues: { statut },
      });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.errors));
      const outcome = await withFicheAccess(
        { kind: "backoffice", organizationId: fixture.org },
        () =>
          pgBusinessViewExecutor(runtime).execute({
            organizationId: fixture.org,
            sql: compiled.value.sql,
            compiled: compiled.value,
            parameters: { statut },
            maxRows: loaded.catalog.maxLimit,
          }),
      );
      if (outcome.status === "error") throw new Error("Exécution de la vue impossible");
      return outcome.rows;
    };
    const rows = await run("payee");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.[0]).toBe("Client test");
    expect(Number(rows[0]?.[1])).toBe(aggregate ? 50 : 42);
    expect(await run("annulee")).toHaveLength(0);
  }

  it("S4 — projet hybride : site page et widget assistant actifs partageant modèle et template", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      org: fixture.org,
      key: "r1-s4-template",
      capabilities: ["messages", "theme"],
      identificationModes: ["internal", "anonymous"],
      widget: true,
    });
    const confirmed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant", "website"],
        identificationMode: "anonymous",
        resourceIntents: [{ ref: "support", kind: "model", label: "Support" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "support", ownershipPolicy: "shared" },
          {
            kind: "set_identification_mode",
            surface: "page",
            identificationMode: "anonymous",
          },
          {
            kind: "set_identification_mode",
            surface: "widget",
            identificationMode: "anonymous",
          },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        project: {
          templateParams: { title: "Boutique hybride" },
          channels: {
            page: { enabled: true, theme: {} },
            widget: { enabled: true, theme: {}, widgetConfig: {} },
          },
        },
        models: [
          {
            key: "support",
            label: "Support",
            description: "Ressource partagée support",
            intent: "Répondre aux demandes support",
            fields: [{ name: "question", label: "Question", type: "textarea", required: true }],
            statuses: [],
            renderTemplate: "{{question}}",
            instructions: "Répondre de façon synthétique.",
            ownershipPolicy: "shared",
            role: null,
          },
        ],
      }),
      80,
      50,
      30,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r1-s4-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    expect(generated.bundle?.spec.project.channels.page.enabled).toBe(true);
    expect(generated.bundle?.spec.project.channels.widget.enabled).toBe(true);
    const committed = await commitGenerated(fixture, generated.bundle);
    const channels = (
      await owner.query<Record<string, unknown>>(
        "SELECT channel, enabled, identification_mode FROM chat_link_channels WHERE link_id=$1 ORDER BY channel",
        [committed.result.projectId],
      )
    ).rows;
    expect(channels).toEqual([
      { channel: "page", enabled: true, identification_mode: "anonymous" },
      { channel: "widget", enabled: true, identification_mode: "anonymous" },
    ]);
    const models = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(fixture.org);
    expect(models.filter((model) => model.key === "support")).toHaveLength(1);
  });
  it("A2DM — catalogue, sessions et collecte native enregistrable sur template compatible", async () => {
    const fixture = await makeFixture();
    const raw = a2dmTemplateManifest("gallery-and-collect");
    await seedTemplate({
      org: fixture.org,
      key: "a2dm-r1-template",
      capabilities: [...raw.capabilities],
      identificationModes: [...raw.identificationModes],
      contracts: [a2dmGalleryContract(), a2dmSessionsViewContract()],
      params: [...raw.params],
    });
    await seedTemplate({
      org: fixture.org,
      key: "a2dm-compatible",
      capabilities: [...raw.capabilities],
      identificationModes: [...raw.identificationModes],
      contracts: [a2dmGalleryContract(), a2dmSessionsViewContract()],
      params: [...raw.params],
    });
    const confirmed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: [
          "website",
          "business_models",
          "lead_capture",
          "data_collection",
          "business_views",
        ],
        identificationMode: "anonymous",
        requiredContracts: [
          { key: "gallery", version: 1, provider: "fiche_model" },
          { key: "sessions", version: 1, provider: "business_view" },
        ],
        resourceIntents: [
          { ref: "formations", kind: "model", label: "Formation" },
          { ref: "sessions", kind: "model", label: "Session" },
          { ref: "demandes", kind: "model", label: "Demande" },
          { ref: "equipe", kind: "model", label: "Équipe" },
          { ref: "prochaines-sessions", kind: "business_view", label: "Prochaines sessions" },
        ],
        decisions: [
          { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "equipe", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    const a2dm = a2dmDraft({ galleryBinding: true, sessionsView: true, collectModel: true });
    handler = respond(
      {
        ...a2dm,
        ficheBindings: a2dm.ficheBindings.map((b) => ({
          ...b,
          mapping: { ...b.mapping, collection: "formations" },
        })),
        project: {
          ...a2dm.project,
          ai: { mode: "preferred", preset: "custom", model: "r1-model", required: false },
        },
      },
      140,
      90,
      50,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "a2dm-r1-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.coverage)).toBe("spec_valid");
    expect(
      generated.coverage.capabilities.filter((entry) => entry.capability === "data_collection"),
    ).toEqual([{ capability: "data_collection", covered: true, reason: null }]);
    expect(
      generated.coverage.capabilities.filter((entry) => entry.capability === "lead_capture"),
    ).toEqual([]);
    expect(
      generated.coverage.evidence?.filter((entry) => entry.capability === "data_collection"),
    ).toHaveLength(1);
    // Paramètre omis : la valeur par défaut du manifeste s'applique côté serveur.
    expect(generated.bundle?.spec.project.channels.page.params).toMatchObject({
      title: "A2DM Formation",
      theme_color: "#0f766e",
    });
    expect(generated.bundle?.spec.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ contractKey: "gallery", mode: "fiche_model" }),
        expect.objectContaining({ contractKey: "sessions", mode: "business_view" }),
      ]),
    );
    const spec = generated.bundle?.spec;
    expect(spec?.bindings.find((b) => b.contractKey === "gallery")?.mapping).toMatchObject({
      collection: "items",
    });
    expect(spec?.project.config.fiches.map((f) => f.key)).toEqual(["demandes"]);
    expect(requests).toHaveLength(1);
    const source = generated.generationHash;
    if (!source || !spec) throw new Error("Préparation A2DM manquante");
    // Reconstituer une génération antérieure à L2 dans la base de test seulement.
    const historical = {
      ...generated,
      specHash: "sha256:" + "0".repeat(64),
      bundle: {
        ...generated.bundle,
        spec: {
          ...spec,
          bindings: spec.bindings.map((b) =>
            b.contractKey === "gallery"
              ? { ...b, mapping: { ...(b.mapping as object), collection: "formations" } }
              : b,
          ),
        },
      },
    };
    await owner.query(
      "UPDATE project_spec_generations SET result=$1::jsonb WHERE organization_id=$2 AND session_id=$3 AND generation_hash=$4",
      [JSON.stringify(historical), fixture.org, fixture.sessionId, source],
    );
    const resume = (hash: string, key: string) =>
      generateProjectSpec(pgProjectSpecGenerationDependencies(runtime), fixture.actor, {
        sessionId: fixture.sessionId,
        revisionId: confirmed.revision.id,
        presentationSourceHash: hash,
        selectedTemplate: { publisherId: "onirtech", key, version: "1.0.0", confirmed: true },
      });
    const restored = await resume(source, "a2dm-r1-template");
    expect(restored.bundle).toEqual(generated.bundle);
    expect(restored.generationHash).not.toBe(source);
    expect((await resume(source, "a2dm-r1-template")).generationHash).toBe(restored.generationHash);
    if (!restored.generationHash) throw new Error("Reprise manquante");
    const changed = await resume(restored.generationHash, "a2dm-compatible");
    expect(changed.bundle?.spec.dependencies.templates[0]?.key).toBe("a2dm-compatible");
    expect(changed.bundle?.spec.dependencies.models).toEqual(spec.dependencies.models);
    expect(changed.bundle?.spec.project.config).toEqual(spec.project.config);
    expect(requests).toHaveLength(1);
    const committed = await commitGenerated(fixture, restored.bundle);
    const link = (
      await owner.query<{ actif: boolean }>("SELECT actif FROM chat_links WHERE id=$1", [
        committed.result.projectId,
      ])
    ).rows[0]!;
    expect(link.actif).toBe(false);
    const models = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(fixture.org);
    const demandModel = models.find((model) => model.key === "demandes");
    expect(demandModel).toBeDefined();
    expect(models.map((model) => model.key)).toEqual(
      expect.arrayContaining(["formations", "sessions", "demandes", "equipe"]),
    );
    // Une demande synthétique est effectivement enregistrée via le service natif.
    const created = await pgFicheRepository(owner).create(fixture.org, {
      conversationId: null,
      appUserId: null,
      createdBy: fixture.actor.id,
      ficheCollecteId: demandModel!.id,
      ficheKey: demandModel!.key,
      scopeMode: "global",
      data: { nom: "Camille Synthétique", email: "camille@example.test", message: "Devis" },
    });
    const stored = await pgFicheRepository(owner).findById(fixture.org, created.id);
    expect(stored?.data).toMatchObject({
      nom: "Camille Synthétique",
      email: "camille@example.test",
      message: "Devis",
    });
  });
  it("Mécanicien • pas de catalogue métier implicite, refus traçable et nouvelle analyse explicite", async () => {
    const fixture = await makeFixture();
    const deps = orchestratorDependencies();
    const request = "landingPage pour mécanicien";
    // Un test sur une organisation vide ne prouverait pas le cloisonnement.
    const unexpectedRead = async (): Promise<never> => {
      throw new Error("Lecture métier implicite");
    };
    const scoped = {
      ...deps,
      framing: {
        ...deps.framing,
        inventory: {
          ...deps.framing.inventory,
          models: { list: unexpectedRead, listVersions: unexpectedRead },
          views: { list: unexpectedRead },
        },
      },
    };

    const run = (key: string, extra: Record<string, unknown> = {}) =>
      createProjectCreation(
        scoped,
        fixture.actor,
        fixture.session,
        { request, orientation: "website", ...extra },
        key,
      );
    const output = framingOutput({
      capabilities: ["website"],
      identificationMode: "anonymous",
      resourceIntents: [],
      decisions: [],
    });
    output.brief.orientation = "website";
    output.framing.orientations = ["website"];
    output.framing.criteria.requiredCapabilities = ["website"];
    output.brief.name = "MARQUEUR_CONFIDENTIEL";
    handler = respond(output);
    await expect(
      run("mechanic-invalid-01", { useExistingResources: "true" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(requests).toHaveLength(0);
    for (let n = 0; n < 2; n++)
      await expect(run("mechanic-invalid-01")).rejects.toMatchObject({ status: 502 });
    expect(requests).toHaveLength(3);
    const messages = requests[0]?.messages as { role: string; content: string }[];
    const payload = JSON.parse(messages.find((m) => m.role === "user")?.content ?? "{}");
    expect(payload.authorizedInventory).toMatchObject({
      models: [],
      businessViews: [],
      knowledge: [],
      media: [],
    });
    expect(payload.request).toContain(request);
    expect(messages.map((m) => m.content).join("")).not.toContain("res_model_");
    // Simuler une empreinte déjà enregistrée avant le changement de politique.
    await owner.query(
      "UPDATE project_brief_framings SET request_hash=repeat('f',64) WHERE organization_id=$1",
      [fixture.org],
    );
    await expect(run("mechanic-invalid-01")).rejects.toMatchObject({ status: 502 });
    expect(requests).toHaveLength(3);
    const failure = await owner.query(
      "SELECT failure_code,validation_codes,attempts_used,result FROM project_brief_framings WHERE organization_id=$1",
      [fixture.org],
    );
    expect(failure.rows).toEqual([
      {
        failure_code: "invalid_framing_output",
        validation_codes: ["framing.criteria", "framing.criteria.requiredCapabilities"],
        attempts_used: 3,
        result: null,
      },
    ]);
    await expect(run("mechanic-invalid-01", { useExistingResources: true })).rejects.toMatchObject({
      status: 409,
    });
    expect(requests).toHaveLength(3);
    output.brief.name = "Garage";
    output.framing.criteria.requiredCapabilities = [];
    handler = respond(output);
    const next = await run("mechanic-retry-02");
    expect(next.revision?.brief.name).toBe("Garage");
    expect(next.useExistingResources).toBe(false);
    expect(next.project).toBeNull();
    expect((await run("mechanic-retry-02")).flowId).toBe(next.flowId);
    expect(requests).toHaveLength(4);
    const usage = await owner.query(
      "SELECT count(*)::int AS n FROM ai_usage_events WHERE organization_id=$1",
      [fixture.org],
    );
    expect(usage.rows[0]?.n).toBe(4);
  });
  it("ADR-0206 — Garage Rino, précision spontanée, choix persisté et création", async () => {
    const f = await makeFixture();
    const deps = orchestratorDependencies();
    await pgAiUsageRepository(owner).setDefault(
      f.org,
      "response",
      { kind: "model", providerId: f.providerId, model: f.model },
      null,
    );
    const key = "garage-rino-guide";
    await seedTemplate({
      key,
      org: f.org,
      identificationModes: ["anonymous"],
      capabilities: ["messages", "theme"],
      params: [{ key: "hero", label: "Titre", type: "string", default: "Garage" }],
    });
    requests = [];
    const output = framingOutput({
      capabilities: ["website"],
      identificationMode: "anonymous",
      resourceIntents: [],
      decisions: [],
    });
    output.brief.orientation = "website";
    output.brief.name = "Garage Rino";
    output.framing.orientations = ["website"];
    output.framing.criteria.requiredCapabilities = ["theme"];
    handler = respond(output);
    const start = await createProjectCreation(
      deps,
      f.actor,
      f.session,
      { request: "Créer un site public pour Garage Rino", orientation: "website" },
      "garage-guide-00001",
    );
    const id = start.flowId;
    const edit = await answerProjectCreation(deps, f.actor, id, {
      expectedState: start.stateToken,
      expectedRevision: start.revision?.number,
      questionId: "@project",
      answer: "Présenter aussi les vidanges.",
    });
    const presentation = { mode: "template", publisherId: "onirtech", key, version: "1.0.0" };
    const choice = {
      expectedState: edit.stateToken,
      expectedRevision: edit.revision?.number,
      presentation,
    };
    await expect(
      selectProjectCreation(deps, f.actor, id, { ...choice, values: { unknown: "A" } }),
    ).rejects.toThrow();
    const saved = await selectProjectCreation(deps, f.actor, id, {
      ...choice,
      values: { hero: "Garage Rino" },
    });
    await expect(
      selectProjectCreation(deps, f.actor, id, { ...choice, values: {} }),
    ).rejects.toThrow();
    const current = await getProjectCreation(deps, f.actor, id, f.session.id);
    expect(current.revision?.guided?.presentation?.values).toEqual({ hero: "Garage Rino" });
    expect(current.revision?.guided?.turns).toHaveLength(2);
    expect(current.stateToken).toBe(saved.stateToken);
    expect(requests).toHaveLength(2);
    const confirmed = await confirmProjectCreation(deps, f.actor, id, {
      expectedState: current.stateToken,
      expectedRevision: current.revision?.number,
      revisionId: current.revision?.id,
    });
    handler = respond(
      draftOutput({
        project: {
          mission: "inform",
          ai: { mode: "inherit" },
          templateParams: { hero: "Titre proposé" },
        },
      }),
    );
    const composed = await composeProjectCreation(deps, f.actor, id, {
      expectedState: confirmed.stateToken,
      revisionId: confirmed.revision?.id,
      rendering: presentation,
    });
    expect(composed.composition?.ready).toBe(true);
    const rows = await owner.query(
      "SELECT result #>> '{bundle,spec,project,channels,page,params,hero}' AS title FROM project_spec_generations WHERE organization_id=$1 AND session_id=$2 AND state='completed'",
      [f.org, id],
    );
    expect(rows.rows).toEqual([{ title: "Garage Rino" }]);
    const plan = await resolveProjectCreation(deps, f.actor, f.session, id, {
      expectedState: composed.stateToken,
      choices: [],
    });
    expect(plan.status).toBe("plan_ready");
    const result = await commitProjectCreation(deps, f.actor, f.session, id, {
      expectedState: plan.stateToken,
    });
    expect(result.project?.id).toBeTruthy();
    expect(requests).toHaveLength(3);
  });

  it("Site nutrition — image de présentation sans photothèque ni nouveau modèle, paiement différé", async () => {
    const f = await makeFixture();
    const deps = orchestratorDependencies();
    await pgAiUsageRepository(owner).setDefault(
      f.org,
      "response",
      { kind: "model", providerId: f.providerId, model: f.model },
      null,
    );
    const key = "nutrition-editorial";
    await seedTemplate({
      key,
      org: f.org,
      identificationModes: ["anonymous"],
      capabilities: ["messages", "theme"],
      imageParam: true,
    });
    requests = [];
    const initial = framingOutput({
      capabilities: ["website", "media"],
      identificationMode: "anonymous",
      resourceIntents: [],
      decisions: [],
    });
    initial.brief.orientation = "website";
    initial.framing.orientations = ["website"];
    initial.framing.criteria.requiredCapabilities = ["theme", "media"];
    const payment = { requested: "Paiement intégré", reason: "À traiter séparément" };
    handler = respond({
      ...initial,
      framing: { ...initial.framing, feasibility: "partial", unsupportedPromises: [payment] },
    });
    const start = await createProjectCreation(
      deps,
      f.actor,
      f.session,
      { request: "Site pour mes barres protéinées avec photos", orientation: "website" },
      "nutrition-image-01",
    );
    const revision = start.revision;
    if (!revision) throw Error("Révision absente");
    expect(revision.brief.requestedCapabilities).toEqual(["website"]);
    expect(revision.framing.unsupportedPromises).toEqual([payment]);
    expect(revision.templateOptions.find((t) => t.key === key)?.selectable).toBe(true);
    const confirm = {
      expectedRevision: revision.number,
      revisionId: revision.id,
      expectedState: start.stateToken,
    };
    await expect(confirmProjectCreation(deps, f.actor, start.flowId, confirm)).rejects.toThrow(
      "Acceptation",
    );
    const confirmed = await confirmProjectCreation(deps, f.actor, start.flowId, {
      ...confirm,
      acceptedDeferred: [payment.requested],
    });
    expect(requests).toHaveLength(1);
    handler = respond(
      draftOutput({
        project: {
          mission: "inform",
          ai: { mode: "inherit" },
          templateParams: { product_image: "" },
        },
      }),
    );
    const result = await composeProjectCreation(deps, f.actor, start.flowId, {
      expectedState: confirmed.stateToken,
      revisionId: revision.id,
      rendering: { mode: "template", publisherId: "onirtech", key, version: "1.0.0" },
    });
    expect(result.composition).toMatchObject({
      ready: true,
      blockers: [],
      resources: { models: [], views: [] },
    });
    const review = await resolveProjectCreation(deps, f.actor, f.session, start.flowId, {
      expectedState: result.stateToken,
      choices: [],
    });
    expect(review.status, JSON.stringify(review.plan?.choices)).toBe("plan_ready");
    expect(review.project).toBeNull();
    const committed = await commitProjectCreation(deps, f.actor, f.session, start.flowId, {
      expectedState: review.stateToken,
    });
    expect(committed.project?.id).toBeTruthy();
    expect(requests).toHaveLength(2);
  });

  it("Garage — on recharge les choix d’une révision confirmée sans refaire le cadrage", async () => {
    const fixture = await makeFixture();
    const deps = orchestratorDependencies();
    const key = "garage-website";
    requests = [];
    const output = framingOutput({
      capabilities: ["website"],
      identificationMode: "anonymous",
      resourceIntents: [],
      decisions: [],
    });
    output.brief.orientation = "website";
    output.framing.orientations = ["website"];
    output.framing.criteria.requiredCapabilities = [];
    handler = respond(output);
    const created = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      { request: "Landing page pour mécanicien", orientation: "website" },
      "garage-reload-01",
    );
    if (!created.revision) throw new Error("Cadrage du garage absent");
    const confirmed = await confirmProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: created.stateToken,
      revisionId: created.revision.id,
      expectedRevision: created.revision.number,
    });
    expect(confirmed.revision?.nativeRendering.available).toBe(false);
    expect(confirmed.revision?.templateOptions.some((t) => t.key === key)).toBe(false);
    const { versionId } = await seedTemplate({
      org: fixture.org,
      key,
      identificationModes: ["anonymous"],
    });
    const resume = () =>
      getProjectCreation(deps, fixture.actor, created.flowId, fixture.session.id);
    const read = await resume();
    expect(read.stateToken).toBe(confirmed.stateToken);
    expect(read.revision?.id).toBe(confirmed.revision?.id);
    expect(read.revision?.templateOptions.find((t) => t.key === key)).toMatchObject({
      selectable: true,
      bucket: "installed_compatible",
    });
    await owner.query("UPDATE visual_template_versions SET health_status='error' WHERE id=$1", [
      versionId,
    ]);
    expect((await resume()).revision?.templateOptions.find((t) => t.key === key)?.selectable).toBe(
      false,
    );
    expect(requests).toHaveLength(1);
  });

  it("L3 — sélectionner les champs puis créer une transmission désactivée", async () => {
    const fixture = await makeFixture();
    const deps = orchestratorDependencies();
    requests = [];
    const framed = framingOutput({
      capabilities: ["assistant", "data_collection"],
      identificationMode: "internal",
      resourceIntents: [{ ref: "support", kind: "model", label: "Support" }],
      decisions: [{ kind: "set_model_ownership", modelRef: "support", ownershipPolicy: "shared" }],
    });
    handler = respond(
      { ...framed, framing: { ...framed.framing, transferModelRef: "support" } },
      90,
      50,
      40,
    );
    const idempotency = "l3-transfer-flow-key-0001";
    const created = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      {
        request:
          "Créer un assistant interne simple pour collecter et transmettre les questions validées au support.",
      },
      idempotency,
    );
    expect(created.flowId).toBeTruthy();
    expect(created.revision?.nativeRendering.available).toBe(true);
    expect(requests).toHaveLength(1);
    const replay = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      {
        request:
          "Créer un assistant interne simple pour collecter et transmettre les questions validées au support.",
      },
      idempotency,
    );
    expect(replay.flowId).toBe(created.flowId);
    expect(requests).toHaveLength(1);
    const confirmed = await confirmProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: created.stateToken,
      revisionId: created.revision!.id,
      expectedRevision: created.revision!.number,
    });
    expect(confirmed.status).toBe("confirmed");
    requests = [];
    handler = respond(
      draftOutput({
        project: { collectionModelKeys: ["support"] },
        models: [
          {
            key: "support",
            label: "Support",
            description: "Réponses support",
            intent: "Répondre aux questions internes",
            fields: [{ name: "question", label: "Question", type: "textarea", required: true }],
            statuses: [],
            renderTemplate: "{{question}}",
            instructions: "Répondre de façon synthétique.",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "question" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const composed = await composeProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: confirmed.stateToken,
      revisionId: confirmed.revision!.id,
      rendering: { mode: "native" },
    });
    expect(composed.status).toBe("composed");
    expect(JSON.stringify(requests)).not.toContain("res_model_");

    expect(composed.composition?.monitoring?.transferRequired).toBe(true);
    await expect(resolveAllChoices(deps, fixture, created.flowId)).rejects.toThrow(/champs/);
    const input = {
      expectedState: composed.stateToken,
      revisionId: confirmed.revision!.id,
      rendering: { mode: "native" },
      adjustment: { kind: "transfer", key: "support", fields: ["question"] },
    };
    const edited = await composeProjectCreation(deps, fixture.actor, created.flowId, input);
    expect(edited.composition?.monitoring?.transfer?.fields).toEqual(["question"]);
    await expect(
      composeProjectCreation(deps, fixture.actor, created.flowId, input),
    ).rejects.toThrow();
    const resolved = await resolveAllChoices(deps, fixture, created.flowId);
    expect(resolved.plan?.status).toBe("plan_ready");
    const commit = (destination: string) =>
      commitProjectCreation(deps, fixture.actor, fixture.session, created.flowId, {
        expectedState: resolved.stateToken,
        destination,
      });
    await expect(commit("http://127.0.0.1")).rejects.toThrow();
    const createdProject = await commit("https://example.org/transmettre");
    expect(createdProject.status).toBe("created");
    expect(JSON.stringify(createdProject)).not.toContain("example.org");
    const hooks = await owner.query(
      "SELECT e.enabled,t.event_type,e.field_mappings FROM webhook_endpoints e JOIN webhook_endpoint_triggers t ON t.endpoint_id=e.id WHERE e.organization_id=$1 AND e.chat_link_id=$2",
      [fixture.org, createdProject.project?.id],
    );
    expect(hooks.rows).toMatchObject([
      { enabled: false, event_type: "fiche.validated", field_mappings: [{ field: "question" }] },
    ]);

    // L4. No automatic replay of the sender's destination across organizations.
    const options = {
      acknowledgeSensitiveContent: true as const,
      includeRecords: false,
      includeWebhooks: true,
    };
    const exported = await readProjectBundleExport(
      runtime,
      fixture.actor,
      String(createdProject.project?.id),
      options,
    );
    expect(exported.text).not.toContain("example.org");
    const portable = parseProjectBundle(exported.text);
    if (!portable.ok) throw Error("Export de la transmission invalide");
    expect(portable.bundle.spec.dependencies.secrets).toHaveLength(1);
    expect(portable.bundle.spec.webhooks).toMatchObject([
      { enabledRequested: false, fieldMappings: [{ field: "question" }] },
    ]);
    const recipient = await makeFixture();
    const imported = await commitGenerated(
      recipient,
      portable.bundle,
      new Map(),
      "https://example.net/reception",
    );
    const id = imported.result.projectId;
    const target = await owner.query(
      "SELECT h.enabled,h.url,h.field_mappings,l.actif,t.event_type FROM webhook_endpoints h JOIN chat_links l ON l.id=h.chat_link_id AND l.organization_id=h.organization_id JOIN webhook_endpoint_triggers t ON t.endpoint_id=h.id WHERE h.organization_id=$1 AND h.chat_link_id=$2",
      [recipient.org, id],
    );
    expect(target.rows).toMatchObject([
      {
        enabled: false,
        actif: false,
        url: "https://example.net/reception",
        event_type: "fiche.validated",
        field_mappings: [{ field: "question" }],
      },
    ]);
    const again = await readProjectBundleExport(runtime, recipient.actor, id, options);
    expect(again.text).not.toMatch(/example\.(org|net)/);
    const roundTrip = parseProjectBundle(again.text);
    if (!roundTrip.ok) throw Error("Réexport invalide");
    expect(roundTrip.bundle.spec.webhooks[0]?.fieldMappings).toEqual(
      portable.bundle.spec.webhooks[0]?.fieldMappings,
    );
    expect(requests).toHaveLength(1);
  });

  it("R2 — orchestrateur + rendu natif assistant simple jusqu'à la création réelle", async () => {
    const fixture = await makeFixture();
    const deps = orchestratorDependencies();
    requests = [];
    handler = respond(
      framingOutput({
        capabilities: ["assistant"],
        identificationMode: "internal",
        resourceIntents: [{ ref: "support", kind: "model", label: "Support" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "support", ownershipPolicy: "shared" },
        ],
      }),
      90,
      50,
      40,
    );
    const idempotency = "r2-native-flow-key-0001";
    const created = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      {
        request: "Créer un assistant interne simple pour répondre aux questions de l'équipe.",
      },
      idempotency,
    );
    expect(created.flowId).toBeTruthy();
    expect(created.revision?.nativeRendering.available).toBe(true);
    expect(requests).toHaveLength(1);
    const replay = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      {
        request: "Créer un assistant interne simple pour répondre aux questions de l'équipe.",
      },
      idempotency,
    );
    expect(replay.flowId).toBe(created.flowId);
    expect(requests).toHaveLength(1);
    const confirmed = await confirmProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: created.stateToken,
      revisionId: created.revision!.id,
      expectedRevision: created.revision!.number,
    });
    expect(confirmed.status).toBe("confirmed");
    requests = [];
    handler = respond(
      draftOutput({
        models: [
          {
            key: "support",
            label: "Support",
            description: "Réponses support",
            intent: "Répondre aux questions internes",
            fields: [{ name: "question", label: "Question", type: "textarea", required: true }],
            statuses: [],
            renderTemplate: "{{question}}",
            instructions: "Répondre de façon synthétique.",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "question" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const composed = await composeProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: confirmed.stateToken,
      revisionId: confirmed.revision!.id,
      rendering: { mode: "native" },
    });
    expect(composed.status).toBe("composed");
    expect(JSON.stringify(requests)).not.toContain("res_model_");
    expect(composed.composition).toMatchObject({
      ready: true,
      rendering: "native",
      template: null,
    });
    expect(composed.composition?.resources.models).toContain("Support");
    const resolved = await resolveAllChoices(deps, fixture, created.flowId);
    expect(resolved.plan?.status).toBe("plan_ready");
    expect(resolved.plan?.summary.length).toBeGreaterThan(0);
    await expect(
      commitProjectCreation(deps, fixture.actor, fixture.session, created.flowId, {}),
    ).rejects.toThrow("Confirmation");
    await expect(
      createProjectCreation(
        deps,
        fixture.actor,
        fixture.session,
        { request: "Une autre demande réelle." },
        idempotency,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const resumedInAnotherSession = await getProjectCreation(
      deps,
      fixture.actor,
      created.flowId,
      randomUUID(),
    );
    expect(resumedInAnotherSession.plan).toBeNull();
    expect(resumedInAnotherSession.status).toBe("composed");
    expect(resumedInAnotherSession.reviewChanged).toBe(true);

    // Old and renewed login sessions belong to one flow. The ledger, not the
    // potentially incomplete list of progress events, accounts for both calls.
    for (const sessionId of [fixture.session.id, randomUUID()]) {
      await appendJournalEvents(
        runtime,
        {
          organizationId: fixture.org,
          actorId: fixture.actor.id,
          sessionId,
          flowId: created.flowId,
          runId: randomUUID(),
        },
        "compose",
        [{ seq: 1, elapsedMs: 5, stage: "compose", rule: "private-marker" }],
      );
    }
    const history = await readProjectHistory(runtime, fixture.actor, created.flowId, null);
    expect(history?.usage).toEqual({ measured: "170", estimated: "0", unknown: "0" });
    expect(history?.events).toHaveLength(2);
    expect(JSON.stringify(history)).not.toContain("private-marker");
    expect(
      await readProjectHistory(
        runtime,
        { ...fixture.actor, id: randomUUID() },
        created.flowId,
        null,
      ),
    ).toBeNull();
    expect(
      await readProjectHistory(
        runtime,
        { ...fixture.actor, organizationId: randomUUID() },
        created.flowId,
        null,
      ),
    ).toBeNull();
    await expect(
      readProjectHistory(runtime, { ...fixture.actor, role: "lecteur" }, created.flowId, null),
    ).rejects.toThrow();
    expect(requests).toHaveLength(1);
    // An actual second review invalidates the first displayed state.
    const reReviewed = await resolveAllChoices(deps, fixture, created.flowId);
    expect(reReviewed.stateToken).not.toBe(resolved.stateToken);
    await expect(
      commitProjectCreation(deps, fixture.actor, fixture.session, created.flowId, {
        expectedState: resolved.stateToken,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const confirmation = { expectedState: reReviewed.stateToken };
    // Inject a concurrent application transition between plan reconstruction and commit.
    const racing = {
      ...deps,
      commit: async (input: Parameters<ProjectCreationOrchestratorDependencies["commit"]>[0]) => {
        await deps.flows.update(
          fixture.org,
          fixture.actor.id,
          created.flowId,
          reReviewed.stateToken,
          {
            status: "composed",
            planHash: null,
            planBasisHash: null,
            choices: [],
          },
        );
        return deps.commit(input);
      },
    };
    await expect(
      commitProjectCreation(racing, fixture.actor, fixture.session, created.flowId, confirmation),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      (await owner.query("SELECT id FROM chat_links WHERE organization_id=$1", [fixture.org]))
        .rowCount,
    ).toBe(0);

    const ready = await resolveAllChoices(deps, fixture, created.flowId);
    const input = { expectedState: ready.stateToken };
    await expect(
      commitProjectCreation(
        orchestratorDependencies(true),
        fixture.actor,
        fixture.session,
        created.flowId,
        input,
      ),
    ).rejects.toThrow("Injected transaction failure");
    expect(
      (await owner.query("SELECT id FROM chat_links WHERE organization_id=$1", [fixture.org]))
        .rowCount,
    ).toBe(0);
    expect(
      (await getProjectCreation(deps, fixture.actor, created.flowId, fixture.session.id)).status,
    ).toBe("plan_ready");
    expect(
      (
        await owner.query(
          "SELECT project_id FROM project_final_plan_commits WHERE organization_id=$1",
          [fixture.org],
        )
      ).rowCount,
    ).toBe(0);

    // Simulate the native commit succeeding, but its caller never gets the response.
    const lostResponse = {
      ...deps,
      commit: async (args: Parameters<ProjectCreationOrchestratorDependencies["commit"]>[0]) => {
        await deps.commit(args);
        throw new Error("Injected lost response");
      },
    };
    await expect(
      commitProjectCreation(lostResponse, fixture.actor, fixture.session, created.flowId, input),
    ).rejects.toThrow("Injected lost response");
    const committed = await getProjectCreation(
      deps,
      fixture.actor,
      created.flowId,
      fixture.session.id,
    );
    expect(committed.status).toBe("created");
    expect(committed.project?.id).toBeTruthy();
    expect(committed.project?.activationPath).toBe("/liens");
    const replayCommit = await commitProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      created.flowId,
      input,
    );
    expect(replayCommit.project?.id).toBe(committed.project?.id);
    expect(
      (await owner.query("SELECT id FROM chat_links WHERE organization_id=$1", [fixture.org]))
        .rowCount,
    ).toBe(1);
    expect(requests).toHaveLength(1);
    const channels = (
      await owner.query<{ channel: string; enabled: boolean; template_id: string | null }>(
        `SELECT c.channel, c.enabled, c.visual_template_id AS template_id
           FROM chat_link_channels c WHERE c.link_id=$1 ORDER BY c.channel`,
        [committed.project?.id],
      )
    ).rows;
    expect(channels).toEqual([
      { channel: "page", enabled: true, template_id: null },
      { channel: "widget", enabled: false, template_id: null },
    ]);
    const link = (
      await owner.query<{ actif: boolean }>("SELECT actif FROM chat_links WHERE id=$1", [
        committed.project?.id,
      ])
    ).rows[0];
    expect(link?.actif).toBe(false);
  });

  it("R2 — refuse le commit si une ressource réutilisée est modifiée (pas de fallback create)", async () => {
    const fixture = await makeFixture();
    await seedTemplate({
      org: fixture.org,
      key: "r2-reuse-guard",
      capabilities: ["messages", "knowledge"],
      identificationModes: ["internal"],
    });
    const deps = orchestratorDependencies();
    const source = await pgFicheCollecteRepository(owner, { bypassCache: true }).create(
      fixture.org,
      {
        key: `source-r2-${randomUUID().slice(0, 8)}`,
        label: "Source R2",
        description: "Source existante",
        intent: "Répondre",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "Ne pas modifier",
        ownershipPolicy: "shared",
      },
      null,
    );
    await pgFicheCollecteRepository(owner, { bypassCache: true }).setRetrieval(
      fixture.org,
      source.id,
      functionalModel().retrieval!,
    );
    const sourceRef = projectResourceRef(fixture.org, "model", source.id);
    requests = [];
    handler = respond(
      framingOutput({
        capabilities: ["assistant", "knowledge"],
        resourceIntents: [{ ref: "source-r2", kind: "model", label: "Source R2" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "source-r2", ownershipPolicy: "shared" },
        ],
      }),
      90,
      50,
      40,
    );
    const created = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      {
        request: "Créer un assistant qui utilise la source existante.",
        useExistingResources: true,
      },
      "r2-reuse-guard-flow",
    );
    expect(created.useExistingResources).toBe(true);
    expect(JSON.stringify(requests)).toContain(sourceRef);
    const confirmed = await confirmProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: created.stateToken,
      revisionId: created.revision!.id,
      expectedRevision: created.revision!.number,
    });
    requests = [];
    handler = respond(
      draftOutput({
        reuse: [{ resourceRef: sourceRef, kind: "model", key: "source-r2" }],
        sources: [
          {
            modelKey: "source-r2",
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source", prix: "context", description: "context" },
          },
        ],
      }),
      80,
      50,
      30,
    );
    await composeProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: confirmed.stateToken,
      revisionId: confirmed.revision!.id,
      rendering: {
        mode: "template",
        publisherId: "onirtech",
        key: "r2-reuse-guard",
        version: "1.0.0",
      },
    });
    const resolved = await resolveAllChoices(deps, fixture, created.flowId);
    expect(resolved.plan?.status).toBe("plan_ready");
    await owner.query(
      "DELETE FROM project_creation_reuse_provenance WHERE organization_id=$1 AND flow_id=$2",
      [fixture.org, created.flowId],
    );
    await expect(
      commitProjectCreation(deps, fixture.actor, fixture.session, created.flowId, {
        expectedState: resolved.stateToken,
      }),
    ).rejects.toThrow("Provenance de réutilisation incomplète");
    expect(
      (await owner.query("SELECT id FROM chat_links WHERE organization_id=$1", [fixture.org]))
        .rowCount,
    ).toBe(0);

    await composeProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: resolved.stateToken,
      revisionId: confirmed.revision!.id,
      rendering: {
        mode: "template",
        publisherId: "onirtech",
        key: "r2-reuse-guard",
        version: "1.0.0",
      },
    });
    const ready = await resolveAllChoices(deps, fixture, created.flowId);
    expect(ready.plan?.status).toBe("plan_ready");
    expect(requests).toHaveLength(1);
    await owner.query(
      "UPDATE fiche_collectes SET label='Source modifiée' WHERE organization_id=$1 AND id=$2",
      [fixture.org, source.id],
    );
    await expect(
      commitProjectCreation(deps, fixture.actor, fixture.session, created.flowId, {
        expectedState: ready.stateToken,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const count = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1",
      [fixture.org],
    );
    expect(count.rows[0]?.n).toBe(0);
    const provenance = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM project_creation_reuse_provenance WHERE organization_id=$1 AND flow_id=$2",
      [fixture.org, created.flowId],
    );
    expect(provenance.rows[0]?.n).toBe(1);
  });
  it("R3 — export natif courant sans tables R2 puis import réel dans un second tenant", async () => {
    const fixture = await makeFixture();
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const source = await repo.create(
      fixture.org,
      {
        key: `base-r3-${randomUUID().slice(0, 8)}`,
        label: "Base R3",
        description: "Données existantes",
        intent: "Répondre",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "Instructions R3 natives",
        ownershipPolicy: "shared",
      },
      null,
    );
    await repo.setRetrieval(fixture.org, source.id, functionalModel().retrieval!);
    const sourceRef = projectResourceRef(fixture.org, "model", source.id);
    const framed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant"],
        identificationMode: "internal",
        resourceIntents: [{ ref: "base-r3", kind: "model", label: "Base R3" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "base-r3", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        reuse: [{ resourceRef: sourceRef, kind: "model", key: "base-r3" }],
        sources: [
          {
            modelKey: "base-r3",
            enabled: true,
            mode: "all",
            fieldUsage: {
              nom: "context_and_source",
              prix: "context",
              description: "context",
            },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        useExistingResources: true,
        sessionId: fixture.sessionId,
        revisionId: framed.revision.id,
        selectedTemplate: null,
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const created = await commitGenerated(fixture, generated.bundle);
    expect(created.result.projectId).toBeTruthy();
    // No R2 orchestration rows are needed by native export.
    const flows = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM project_creations WHERE organization_id=$1 AND project_id=$2",
      [fixture.org, created.result.projectId],
    );
    expect(flows.rows[0]?.n).toBe(0);
    const exported = await readProjectBundleExport(
      runtime,
      fixture.actor,
      created.result.projectId,
      {
        acknowledgeSensitiveContent: true,
        includeRecords: false,
      },
    );
    const parsed = parseProjectBundle(exported.text);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error("export invalide");
    expect(parsed.bundle.spec.project.activationRequested).toBe(false);
    expect(parsed.bundle.spec.project.channels.page.templateRef).toBeNull();
    expect(parsed.bundle.spec.records).toEqual([]);
    expect(
      parsed.bundle.spec.dependencies.models.some((m) => m.definition.key === source.key),
    ).toBe(true);
    // Round-trip HTTP-like native commit into another tenant.
    const other = await makeFixture();
    const imported = await commitGenerated(other, parsed.bundle);
    expect(imported.result.projectId).toBeTruthy();
    const otherLink = await owner.query<{ actif: boolean; identification_mode: string }>(
      "SELECT actif, identification_mode FROM chat_links WHERE id=$1",
      [imported.result.projectId],
    );
    expect(otherLink.rows[0]).toEqual({ actif: false, identification_mode: "internal" });
    const otherModels = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(
      other.org,
    );
    expect(otherModels.filter((m) => m.key === source.key)).toHaveLength(1);
    const otherExport = await readProjectBundleExport(
      runtime,
      other.actor,
      imported.result.projectId,
      {
        acknowledgeSensitiveContent: true,
        includeRecords: false,
      },
    );
    expect(parseProjectBundle(otherExport.text).ok).toBe(true);
  });
  it("R3 — export natif d'une vue/attachement/binding et import avec template dans un second tenant", async () => {
    const fixture = await makeFixture();
    const seeded = await seedTemplate({
      org: fixture.org,
      key: "r3-s3-template",
      capabilities: ["messages", "data"],
      identificationModes: ["internal"],
      contracts: [viewContract()],
    });
    const framed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["business_views", "activity_monitoring"],
        requiredContracts: [{ key: "sales", version: 1, provider: "business_view" }],
        resourceIntents: [
          { ref: "ventes", kind: "model", label: "Ventes" },
          { ref: "ventes-view", kind: "business_view", label: "Vue ventes" },
        ],
        decisions: [{ kind: "set_model_ownership", modelRef: "ventes", ownershipPolicy: "shared" }],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        models: [
          {
            key: "ventes",
            label: "Ventes",
            description: "Ventes",
            intent: "Suivre",
            fields: [
              { name: "nom", label: "Client", type: "text", required: true },
              { name: "montant", label: "Montant", type: "number", required: true },
              { name: "statut", label: "Statut", type: "text", required: true },
            ],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "Ventes.",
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
        views: [
          {
            key: "ventes-view",
            title: "Ventes R3",
            question: "Ventes par statut ?",
            modelKey: "ventes",
            parameterContractVersion: 1,
            plan: {
              dslVersion: 1,
              kind: "plan",
              plan: {
                source: { modelId: "model:ventes" },
                where: [
                  {
                    kind: "compare",
                    op: "eq",
                    left: { kind: "field", field: "statut" },
                    right: { kind: "param", name: "statut" },
                  },
                ],
                select: [
                  { alias: "nom", expr: { kind: "field", field: "nom" } },
                  { alias: "montant", expr: { kind: "field", field: "montant" } },
                ],
                parameters: [
                  {
                    name: "statut",
                    type: "string",
                    label: "Statut",
                    required: false,
                    allowedSources: ["runtime"],
                  },
                ],
                orderBy: [{ target: "nom", direction: "asc" }],
                limit: 50,
              },
              testVariables: { statut: "payee" },
              runtimeDefaults: { statut: "payee" },
            },
            visualization: { version: 1, kind: "bar", x: "nom", y: "montant" },
            binding: {
              contractKey: "sales",
              surface: "page",
              attachment: {
                enabled: true,
                surfaces: ["page"],
                parameterBindings: [{ parameter: "statut", source: "runtime" }],
                runtimeDefaults: { statut: "payee" },
                exposedColumns: ["nom", "montant"],
                cacheTtlSeconds: 30,
              },
            },
          },
        ],
      }),
      120,
      80,
      40,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: framed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r3-s3-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const created = await commitGenerated(fixture, generated.bundle);
    await owner.query(
      "UPDATE business_views SET title='Ventes R3 modifiée' WHERE organization_id=$1",
      [fixture.org],
    );
    // Deux vues homonymes doivent rester distinguées par leur identité native.
    const originalView = (
      await owner.query<{ id: string }>(
        "SELECT id FROM business_views WHERE organization_id=$1 LIMIT 1",
        [fixture.org],
      )
    ).rows[0]!.id;
    const originalAttachment = (
      await owner.query<{ id: string }>(
        "SELECT id FROM business_view_attachments WHERE organization_id=$1 AND business_view_id=$2",
        [fixture.org, originalView],
      )
    ).rows[0]!.id;
    const originalBinding = (
      await owner.query<{
        id: string;
        template_version_id: string;
        link_id: string;
        surface: string;
        validated_contract_version: number;
        validated_contract_hash: string;
        validated_semantic_hash: string;
        created_by: string | null;
      }>(
        "SELECT id, template_version_id, link_id, surface, validated_contract_version, validated_contract_hash, validated_semantic_hash, created_by FROM template_business_view_bindings WHERE organization_id=$1 AND attachment_id=$2",
        [fixture.org, originalAttachment],
      )
    ).rows[0]!;
    const clonedView = (
      await owner.query<{ id: string }>(
        `INSERT INTO business_views
          (organization_id,title,question,scope,scope_hash,dsl_version,plan,test_variables,
           compiled_sql,plan_hash,sql_hash,compiler_version,model_versions,status,created_by,
           visualization,visualization_source,parameter_contract_version,parameter_contract_hash,
           parameter_semantic_hash,runtime_defaults)
         SELECT organization_id,title,question,scope,scope_hash,dsl_version,plan,test_variables,
                compiled_sql,plan_hash || '-clone',sql_hash,compiler_version,model_versions,status,
                created_by,visualization,visualization_source,parameter_contract_version,
                parameter_contract_hash,parameter_semantic_hash,runtime_defaults
           FROM business_views WHERE id=$1 RETURNING id`,
        [originalView],
      )
    ).rows[0]!.id;
    const clonedAttachment = (
      await owner.query<{ id: string }>(
        `INSERT INTO business_view_attachments
          (organization_id,business_view_id,chat_link_id,enabled,surfaces,parameter_bindings,
           runtime_defaults,exposed_columns,cache_ttl_seconds,validated_contract_version,
           validated_contract_hash,validated_semantic_hash,created_by)
         SELECT $1,$3,chat_link_id,enabled,surfaces,parameter_bindings,
                runtime_defaults,exposed_columns,cache_ttl_seconds,validated_contract_version,
                validated_contract_hash,validated_semantic_hash,created_by
           FROM business_view_attachments WHERE id=$2 AND organization_id=$1 RETURNING id`,
        [fixture.org, originalAttachment, clonedView],
      )
    ).rows[0]!.id;
    await owner.query(
      `INSERT INTO template_business_view_bindings
        (organization_id,template_version_id,contract_key,link_id,surface,attachment_id,
         validated_contract_version,validated_contract_hash,validated_semantic_hash,
         published_at,created_by)
       VALUES ($1,$2,'sales_secondaire',$3,$4,$5,$6,$7,$8,now(),$9)`,
      [
        fixture.org,
        originalBinding.template_version_id,
        originalBinding.link_id,
        originalBinding.surface,
        clonedAttachment,
        originalBinding.validated_contract_version,
        originalBinding.validated_contract_hash,
        originalBinding.validated_semantic_hash,
        originalBinding.created_by,
      ],
    );
    const homonyms = await readProjectBundleExport(
      runtime,
      fixture.actor,
      created.result.projectId,
      { acknowledgeSensitiveContent: true, includeRecords: false },
    );
    const homonymParsed = parseProjectBundle(homonyms.text);
    expect(homonymParsed.ok, JSON.stringify(homonyms)).toBe(true);
    if (!homonymParsed.ok) throw new Error("export homonymes invalide");
    expect(homonymParsed.bundle.spec.businessViews).toHaveLength(2);
    expect(new Set(homonymParsed.bundle.spec.businessViews.map((v) => v.ref)).size).toBe(2);
    expect(homonymParsed.bundle.spec.businessViews.map((v) => v.title)).toEqual([
      "Ventes R3 modifiée",
      "Ventes R3 modifiée",
    ]);
    expect(homonymParsed.bundle.spec.attachments).toHaveLength(2);
    // Two published consumers may point at one native attachment. The other
    // view remains attached only to chat without any template publication.
    await owner.query(
      "UPDATE template_business_view_bindings SET attachment_id=$2 WHERE organization_id=$1 AND contract_key='sales_secondaire'",
      [fixture.org, originalAttachment],
    );
    await owner.query(
      "UPDATE business_view_attachments SET surfaces=ARRAY['chat'], runtime_defaults=$3::jsonb WHERE organization_id=$1 AND id=$2",
      [fixture.org, clonedAttachment, JSON.stringify({ statut: "en_attente" })],
    );
    // Déclarer réellement le second contrat dans le manifeste ET le package
    // natif du template (preuve d'octets cohérente).
    const manifestAsset = (
      await owner.query<{ storage_key: string }>(
        "SELECT storage_key FROM visual_template_assets WHERE version_id=$1 AND path='onirtech.template.json'",
        [seeded.versionId],
      )
    ).rows[0]!;
    const manifestPath = join(mediaDir, manifestAsset.storage_key);
    const originalRawText = await readFileRaw(manifestPath, "utf8");
    const originalAssetMeta = (
      await owner.query<{ sha256: string; size: number }>(
        "SELECT sha256,size FROM visual_template_assets WHERE version_id=$1 AND path='onirtech.template.json'",
        [seeded.versionId],
      )
    ).rows[0]!;
    const originalManifest = (
      await owner.query<{ manifest: Record<string, unknown> }>(
        "SELECT manifest FROM visual_template_versions WHERE id=$1",
        [seeded.versionId],
      )
    ).rows[0]!.manifest;
    const rawManifest = JSON.parse(originalRawText) as {
      data: { contracts: Record<string, unknown>[] };
    };
    rawManifest.data.contracts.push({
      ...rawManifest.data.contracts[0],
      key: "sales_secondaire",
      label: "Ventes secondaires",
    });
    const validatedManifest = validateTemplateManifest(rawManifest, {
      organizationTemplate: false,
    });
    if (!validatedManifest.ok) throw new Error("Manifeste de test invalide");
    const updatedRawBytes = Buffer.from(JSON.stringify(rawManifest), "utf8");
    await writeFile(manifestPath, updatedRawBytes);
    await owner.query(
      "UPDATE visual_template_assets SET sha256=$3,size=$4 WHERE version_id=$1 AND path=$2",
      [
        seeded.versionId,
        "onirtech.template.json",
        createHash("sha256").update(updatedRawBytes).digest("hex"),
        updatedRawBytes.length,
      ],
    );
    await owner.query("UPDATE visual_template_versions SET manifest=$2::jsonb WHERE id=$1", [
      seeded.versionId,
      JSON.stringify(validatedManifest.value),
    ]);
    // Un attachement actif dont le contrat validé ne correspond plus est refusé.
    const originalAttachmentContract = (
      await owner.query<{ validated_contract_hash: string }>(
        "SELECT validated_contract_hash FROM business_view_attachments WHERE organization_id=$1 AND id=$2",
        [fixture.org, originalAttachment],
      )
    ).rows[0]!.validated_contract_hash;
    await owner.query(
      "UPDATE business_view_attachments SET validated_contract_hash='stale-contract' WHERE organization_id=$1 AND id=$2",
      [fixture.org, originalAttachment],
    );
    await expect(
      readProjectBundleExport(runtime, fixture.actor, created.result.projectId, {
        acknowledgeSensitiveContent: true,
        includeRecords: false,
      }),
    ).rejects.toThrow("Vue métier à revalider avant export");
    await owner.query(
      "UPDATE business_view_attachments SET validated_contract_hash=$3 WHERE organization_id=$1 AND id=$2",
      [fixture.org, originalAttachment, originalAttachmentContract],
    );
    const mixed = await readProjectBundleExport(runtime, fixture.actor, created.result.projectId, {
      acknowledgeSensitiveContent: true,
      includeRecords: false,
    });
    const mixedParsed = parseProjectBundle(mixed.text);
    if (!mixedParsed.ok) throw new Error("Export multi-consommateur invalide");
    const portable = mixedParsed.bundle.spec;
    expect(portable.businessViews).toHaveLength(2);
    expect(portable.attachments).toHaveLength(2);
    const chat = portable.attachments.find(
      (a) => a.kind === "declared" && a.surfaces.includes("chat"),
    );
    if (chat?.kind !== "declared") throw new Error("Attachement chat perdu");
    expect(chat.runtimeDefaults).toEqual({ statut: "en_attente" });
    expect(
      portable.businessViews.find((v) => v.ref === chat.viewRef)?.plan.runtimeDefaults,
    ).toEqual({ statut: "payee" });
    const bound = portable.attachments.find((a) => a.ref !== chat.ref);
    if (!bound) throw new Error("Attachement partagé perdu");
    const refs = portable.bindings.flatMap((b) =>
      b.mode === "business_view" ? [b.attachmentRef] : [],
    );
    expect(refs).toEqual([bound.ref, bound.ref]);
    // Réimport PostgreSQL réel : vue chat sans template + attachement partagé
    // par deux contrats réellement déclarés, avec défauts distincts conservés.
    const mixedOther = await makeFixture();
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) SELECT $1, template_id FROM visual_template_versions WHERE id=$2",
      [mixedOther.org, seeded.versionId],
    );
    const mixedImported = await commitGenerated(mixedOther, mixedParsed.bundle);
    expect(mixedImported.result.projectId).toBeTruthy();
    const mixedState = await owner.query<{
      actif: boolean;
      views: number;
      attachments: number;
      bindings: number;
      distinct_attachment: number;
    }>(
      `SELECT l.actif,
              (SELECT count(*)::int FROM business_views v WHERE v.organization_id=l.organization_id) AS views,
              (SELECT count(*)::int FROM business_view_attachments a WHERE a.organization_id=l.organization_id AND a.chat_link_id=l.id) AS attachments,
              (SELECT count(*)::int FROM template_business_view_bindings b WHERE b.organization_id=l.organization_id AND b.link_id=l.id) AS bindings,
              (SELECT count(DISTINCT b.attachment_id)::int FROM template_business_view_bindings b WHERE b.organization_id=l.organization_id AND b.link_id=l.id) AS distinct_attachment
         FROM chat_links l WHERE l.organization_id=$1 AND l.id=$2`,
      [mixedOther.org, mixedImported.result.projectId],
    );
    expect(mixedState.rows[0]).toEqual({
      actif: false,
      views: 2,
      attachments: 2,
      bindings: 2,
      distinct_attachment: 1,
    });
    const mixedChat = await owner.query<{
      attachment_defaults: Record<string, unknown>;
      view_defaults: Record<string, unknown>;
      bound: number;
    }>(
      `SELECT a.runtime_defaults AS attachment_defaults, v.runtime_defaults AS view_defaults,
              (SELECT count(*)::int FROM template_business_view_bindings b
                WHERE b.organization_id=a.organization_id AND b.attachment_id=a.id) AS bound
         FROM business_view_attachments a
         JOIN business_views v ON v.id=a.business_view_id AND v.organization_id=a.organization_id
        WHERE a.organization_id=$1 AND a.chat_link_id=$2 AND 'chat'=ANY(a.surfaces)`,
      [mixedOther.org, mixedImported.result.projectId],
    );
    expect(mixedChat.rows[0]).toMatchObject({
      attachment_defaults: { statut: "en_attente" },
      view_defaults: { statut: "payee" },
      bound: 0,
    });
    await writeFile(manifestPath, originalRawText);
    await owner.query(
      "UPDATE visual_template_assets SET sha256=$3,size=$4 WHERE version_id=$1 AND path=$2",
      [
        seeded.versionId,
        "onirtech.template.json",
        originalAssetMeta.sha256,
        originalAssetMeta.size,
      ],
    );
    await owner.query("UPDATE visual_template_versions SET manifest=$2::jsonb WHERE id=$1", [
      seeded.versionId,
      JSON.stringify(originalManifest),
    ]);
    await owner.query(
      "DELETE FROM template_business_view_bindings WHERE organization_id=$1 AND contract_key='sales_secondaire'",
      [fixture.org],
    );
    await owner.query("DELETE FROM business_view_attachments WHERE organization_id=$1 AND id=$2", [
      fixture.org,
      clonedAttachment,
    ]);
    await owner.query("DELETE FROM business_views WHERE organization_id=$1 AND id=$2", [
      fixture.org,
      clonedView,
    ]);
    const exported = await readProjectBundleExport(
      runtime,
      fixture.actor,
      created.result.projectId,
      { acknowledgeSensitiveContent: true, includeRecords: false },
    );
    const parsed = parseProjectBundle(exported.text);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error("export S3 invalide");
    expect(parsed.bundle.spec.businessViews).toHaveLength(1);
    expect(parsed.bundle.spec.businessViews[0]?.title).toBe("Ventes R3 modifiée");
    expect(parsed.bundle.spec.attachments).toHaveLength(1);
    expect(
      parsed.bundle.spec.bindings.some(
        (b) => b.mode === "business_view" && b.contractKey === "sales",
      ),
    ).toBe(true);
    const other = await makeFixture();
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) SELECT $1, template_id FROM visual_template_versions WHERE id=$2",
      [other.org, seeded.versionId],
    );
    const imported = await commitGenerated(other, parsed.bundle);
    expect(imported.result.projectId).toBeTruthy();
    const otherView = await owner.query<{ title: string; status: string }>(
      "SELECT title,status FROM business_views WHERE organization_id=$1",
      [other.org],
    );
    expect(otherView.rows).toEqual([{ title: "Ventes R3 modifiée", status: "active" }]);
    const otherAttachment = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM business_view_attachments WHERE organization_id=$1 AND chat_link_id=$2",
      [other.org, imported.result.projectId],
    );
    expect(otherAttachment.rows[0]?.n).toBe(1);
    const otherBinding = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM template_business_view_bindings WHERE organization_id=$1 AND link_id=$2",
      [other.org, imported.result.projectId],
    );
    expect(otherBinding.rows[0]?.n).toBe(1);
  });
  it("R3 — export/import hybride page+widget avec template et paramètres", async () => {
    const fixture = await makeFixture();
    const seeded = await seedTemplate({
      org: fixture.org,
      key: "r3-s4-template",
      capabilities: ["messages", "theme"],
      identificationModes: ["internal", "anonymous"],
      widget: true,
    });
    const framed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant", "website"],
        identificationMode: "anonymous",
        resourceIntents: [{ ref: "support", kind: "model", label: "Support" }],
        decisions: [
          { kind: "set_model_ownership", modelRef: "support", ownershipPolicy: "shared" },
          { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
          { kind: "set_identification_mode", surface: "widget", identificationMode: "anonymous" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        project: {
          ...draftOutput().project,
          templateParams: { title: "Hybride R3" },
          channels: {
            page: { enabled: true, theme: {} },
            widget: { enabled: true, theme: {}, widgetConfig: {} },
          },
        },
        models: [
          {
            key: "support",
            label: "Support",
            description: "Support",
            intent: "Répondre",
            fields: [{ name: "question", label: "Question", type: "textarea", required: true }],
            statuses: [],
            renderTemplate: "{{question}}",
            instructions: "Support.",
            ownershipPolicy: "shared",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "question" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        sessionId: fixture.sessionId,
        revisionId: framed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r3-s4-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const created = await commitGenerated(fixture, generated.bundle);
    const exported = await readProjectBundleExport(
      runtime,
      fixture.actor,
      created.result.projectId,
      { acknowledgeSensitiveContent: true, includeRecords: false },
    );
    const parsed = parseProjectBundle(exported.text);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error("export S4 invalide");
    expect(parsed.bundle.spec.project.channels.page.enabled).toBe(true);
    expect(parsed.bundle.spec.project.channels.widget.enabled).toBe(true);
    const other = await makeFixture();
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) SELECT $1, template_id FROM visual_template_versions WHERE id=$2",
      [other.org, seeded.versionId],
    );
    const imported = await commitGenerated(other, parsed.bundle);
    const channels = await owner.query<{ channel: string; enabled: boolean }>(
      "SELECT channel, enabled FROM chat_link_channels WHERE link_id=$1 ORDER BY channel",
      [imported.result.projectId],
    );
    expect(channels.rows).toEqual([
      { channel: "page", enabled: true },
      { channel: "widget", enabled: true },
    ]);
  });
  it("R3 — export/import boutique : owner/registered/profil/binding conservés sans fuite de données", async () => {
    const fixture = await makeFixture();
    const seeded = await seedTemplate({
      org: fixture.org,
      key: "r3-s1-template",
      capabilities: ["messages", "modelForm", "data", "theme"],
      identificationModes: ["registered", "anonymous", "internal"],
      contracts: [ficheContract()],
    });
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const source = await repo.create(
      fixture.org,
      {
        key: `produits-r3-${randomUUID().slice(0, 6)}`,
        label: "Produits R3",
        description: "Catalogue",
        intent: "Lister",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "Produits natifs",
        ownershipPolicy: "shared",
      },
      null,
    );
    await repo.setRetrieval(fixture.org, source.id, functionalModel().retrieval!);
    const ref = projectResourceRef(fixture.org, "model", source.id);
    const framed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant", "data_collection", "registered_users"],
        identificationMode: "registered",
        requiredContracts: [{ key: "products", version: 1, provider: "fiche_model" }],
        resourceIntents: [
          { ref: "produits", kind: "model", label: "Produits" },
          { ref: "commandes", kind: "model", label: "Commandes" },
          { ref: "profil", kind: "model", label: "Profil" },
        ],
        decisions: [
          { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
          { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: true },
          { kind: "set_profile_model", modelRef: "profil" },
          { kind: "set_model_ownership", modelRef: "produits", ownershipPolicy: "shared" },
          { kind: "set_model_ownership", modelRef: "commandes", ownershipPolicy: "owner" },
          { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        project: { collectionModelKeys: ["commandes"] },
        reuse: [{ resourceRef: ref, kind: "model", key: "produits" }],
        models: [
          {
            key: "commandes",
            label: "Commandes",
            description: "Commandes",
            intent: "Collecter",
            fields: [
              { name: "nom", label: "Client", type: "text", required: true },
              { name: "prix", label: "Montant", type: "number", required: true },
              { name: "description", label: "Statut", type: "text", required: false },
            ],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "Privé.",
            ownershipPolicy: "owner",
            role: null,
            retrieval: {
              mode: "index",
              indexFields: [{ name: "nom" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
          {
            key: "profil",
            label: "Profil",
            description: "Profil",
            intent: "Profil",
            fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
            statuses: [],
            renderTemplate: "{{nom}}",
            instructions: "",
            ownershipPolicy: "shared",
            role: "profile",
          },
        ],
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
            maxRows: 50,
          },
        ],
      }),
      110,
      70,
      40,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        useExistingResources: true,
        sessionId: fixture.sessionId,
        revisionId: framed.revision.id,
        selectedTemplate: {
          publisherId: "onirtech",
          key: "r3-s1-template",
          version: "1.0.0",
          confirmed: true,
        },
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const created = await commitGenerated(fixture, generated.bundle);
    const exported = await readProjectBundleExport(
      runtime,
      fixture.actor,
      created.result.projectId,
      { acknowledgeSensitiveContent: true, includeRecords: false },
    );
    const parsed = parseProjectBundle(exported.text);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error("export S1 invalide");
    expect(parsed.bundle.spec.project.registration).toMatchObject({
      kind: "explicit",
      approvalRequired: true,
      twoFactorRequired: true,
      profileModelRef: "profil",
    });
    expect(
      parsed.bundle.spec.dependencies.models.find((m) => m.definition.key === "commandes")
        ?.ownershipPolicy,
    ).toBe("owner");
    expect(parsed.bundle.spec.records).toEqual([]);
    const other = await makeFixture();
    await owner.query(
      "INSERT INTO organization_visual_templates(organization_id,template_id) SELECT $1, template_id FROM visual_template_versions WHERE id=$2",
      [other.org, seeded.versionId],
    );
    const imported = await commitGenerated(other, parsed.bundle);
    const link = await owner.query<{
      identification_mode: string;
      registration_requires_approval: boolean;
      registration_two_factor_required: boolean;
      profile_model_id: string | null;
    }>(
      "SELECT identification_mode, registration_requires_approval, registration_two_factor_required, profile_model_id FROM chat_links WHERE id=$1",
      [imported.result.projectId],
    );
    expect(link.rows[0]).toMatchObject({
      identification_mode: "registered",
      registration_requires_approval: true,
      registration_two_factor_required: true,
    });
    expect(link.rows[0]?.profile_model_id).toBeTruthy();
    const otherModels = await pgFicheCollecteRepository(owner, { bypassCache: true }).list(
      other.org,
    );
    expect(otherModels.find((m) => m.key === "commandes")?.ownershipPolicy).toBe("owner");
    const binding = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM template_fiche_data_bindings WHERE organization_id=$1 AND chat_link_id=$2",
      [other.org, imported.result.projectId],
    );
    expect(binding.rows[0]?.n).toBe(1);
  });
  it("R4 — archive projet : fiches shared sélectionnées, asset SHA256, import réel et réexport", async () => {
    const fixture = await makeFixture();
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const createdModel = await repo.create(
      fixture.org,
      {
        key: `produits-r4-${randomUUID().slice(0, 6)}`,
        label: "Produits R4",
        description: "Catalogue avec image",
        intent: "Lister",
        fields: [
          { name: "nom", label: "Nom", type: "text", required: true },
          { name: "photo", label: "Photo", type: "image", required: false },
        ],
        statuses: [],
        renderTemplate: "{{nom}}",
        instructions: "Produits R4.",
        ownershipPolicy: "shared",
      },
      null,
    );
    await repo.setRetrieval(fixture.org, createdModel.id, functionalModel().retrieval!);
    const modelRef = projectResourceRef(fixture.org, "model", createdModel.id);
    const framed = await frameAndConfirm(
      fixture,
      framingOutput({
        capabilities: ["assistant"],
        identificationMode: "internal",
        resourceIntents: [{ ref: createdModel.key, kind: "model", label: "Produits R4" }],
        decisions: [
          {
            kind: "set_model_ownership",
            modelRef: createdModel.key,
            ownershipPolicy: "shared",
          },
        ],
      }),
    );
    requests = [];
    handler = respond(
      draftOutput({
        reuse: [{ resourceRef: modelRef, kind: "model", key: createdModel.key }],
        sources: [
          {
            modelKey: createdModel.key,
            enabled: true,
            mode: "all",
            fieldUsage: { nom: "context_and_source", photo: "context_and_source" },
          },
        ],
      }),
      80,
      50,
      30,
    );
    const generated = await generateProjectSpec(
      pgProjectSpecGenerationDependencies(runtime),
      fixture.actor,
      {
        useExistingResources: true,
        sessionId: fixture.sessionId,
        revisionId: framed.revision.id,
        selectedTemplate: null,
      },
    );
    expect(generated.status, JSON.stringify(generated.diagnostics)).toBe("spec_valid");
    const project = await commitGenerated(fixture, generated.bundle);
    // Real record + real fiche resource bytes in the same tenant.
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const resourceKey = `orgs/${fixture.org}/fiche-resources/${randomUUID()}.png`;
    await mkdir(join(mediaDir, `orgs/${fixture.org}/fiche-resources`), { recursive: true });
    await writeFile(join(mediaDir, resourceKey), bytes, { flag: "wx" });
    await owner.query(
      "INSERT INTO fiche_resources (organization_id, storage_key, mime, size_bytes) VALUES ($1,$2,'image/png',$3)",
      [fixture.org, resourceKey, bytes.byteLength],
    );
    const record = await pgFicheRepository(owner).create(fixture.org, {
      conversationId: null,
      appUserId: null,
      createdBy: fixture.actor.id,
      ficheCollecteId: createdModel.id,
      ficheKey: createdModel.key,
      definition: {
        key: createdModel.key,
        label: createdModel.label,
        description: createdModel.description,
        systemPrompt: createdModel.intent,
        fields: createdModel.fields,
        statuses: createdModel.statuses,
        renderTemplate: createdModel.renderTemplate,
      },
      data: { nom: "Produit démo R4", photo: resourceKey },
      scopeMode: "global",
    });
    // Without selection, no business data is read or exported.
    const structure = await readProjectBundleExport(
      runtime,
      fixture.actor,
      project.result.projectId,
      {
        acknowledgeSensitiveContent: true,
      },
    );
    const structureParsed = parseProjectBundle(structure.text);
    expect(structureParsed.ok, JSON.stringify(structure)).toBe(true);
    if (structureParsed.ok) expect(structureParsed.bundle.spec.records).toEqual([]);
    expect(structure.diagnostics.some((d) => d.code === "records_not_requested")).toBe(true);
    const exported = await readProjectBundleExport(
      runtime,
      fixture.actor,
      project.result.projectId,
      {
        acknowledgeSensitiveContent: true,
        includeRecords: true,
        includeRecordAssets: true,
        transport: "archive",
        selections: [{ modelRef: createdModel.key, recordId: record.id }],
      },
    );
    expect(exported.archive).toBeDefined();
    const parsed = parseProjectBundle(exported.text);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error("export R4 invalide");
    expect(parsed.bundle.spec.records).toHaveLength(1);
    const firstRecord = parsed.bundle.spec.records[0];
    if (!firstRecord) throw new Error("record exporté absent");
    expect((firstRecord.data as Record<string, unknown>).photo).toEqual({
      $asset: expect.any(String),
    });
    const asset = parsed.bundle.spec.dependencies.assets.find((a) => a.kind === "fiche_resource");
    expect(asset?.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(asset?.archivePath).toMatch(/^assets\//);
    const archiveRead = readFinalProjectArchive(Buffer.from(exported.archive!), {});
    const archiveBundle = (JSON.parse(archiveRead.text) as { bundle: unknown }).bundle;
    expect(archiveRead.supplied.size).toBe(1);
    const other = await makeFixture();
    const imported = await commitGenerated(other, archiveBundle, archiveRead.supplied);
    expect(imported.result.projectId).toBeTruthy();
    const importedRecords = await pgFicheRepository(owner).list(other.org, "toutes");
    expect(importedRecords).toHaveLength(1);
    const importedPhoto = importedRecords[0]?.data.photo;
    expect(typeof importedPhoto).toBe("string");
    expect(String(importedPhoto)).toMatch(new RegExp(`^orgs/${other.org}/fiche-resources/`));
    const importedPath = join(mediaDir, String(importedPhoto));
    expect(await readFileRaw(importedPath)).toEqual(bytes);
    // Réexport du projet importé : mêmes données et nouvel asset portable.
    const reexport = await readProjectBundleExport(
      runtime,
      other.actor,
      imported.result.projectId,
      {
        acknowledgeSensitiveContent: true,
        includeRecords: true,
        includeRecordAssets: true,
        transport: "archive",
        selections: [{ modelRef: createdModel.key, recordId: importedRecords[0]!.id }],
      },
    );
    const reexportParsed = parseProjectBundle(reexport.text);
    expect(reexportParsed.ok, JSON.stringify(reexport)).toBe(true);
    if (reexportParsed.ok) expect(reexportParsed.bundle.spec.records).toHaveLength(1);
  });

  it("R4 — projet manuel exporté, flags sources conservés et package manquant explicite", async () => {
    const fixture = await makeFixture();
    const created = await createChatLink(
      {
        links: pgChatLinkRepository(owner),
        appUsers: pgAppUserRepository(owner),
        confidentialites: pgConfidentialiteRepository(owner),
        visualTemplates: pgVisualTemplateRepository(owner),
        aiProviders: pgAiProviderRepository(owner),
        aiModels: pgAiProviderModelRepository(owner),
        configs: pgChatbotConfigRepository(owner),
        ficheCollectes: pgFicheCollecteRepository(owner, { bypassCache: true }),
      },
      fixture.actor,
      {
        type: "standard",
        label: "Projet manuel R4",
        aiProviderId: fixture.providerId,
        aiModel: fixture.model,
        sources: { connaissances: false, phototheque: true, lien: false },
        config: {
          mission: "inform",
          informationSources: {
            dataSources: {
              models: {},
            },
          },
          systemPrompt: "Réponds aux demandes fictives.",
          simple: {
            role: "Assistant",
            objective: "Répondre",
            language: { mode: "auto" },
            tone: "Neutre",
            guardrails: [],
            extraInstructions: "",
          },
          fiches: [],
        },
      },
    );
    const exported = await readProjectBundleExport(runtime, fixture.actor, created.link.id, {
      acknowledgeSensitiveContent: true,
    });
    const parsed = parseProjectBundle(exported.text);
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) throw new Error("export manuel invalide");
    expect(parsed.bundle.spec.project.legacySources).toMatchObject({
      kind: "explicit",
      flags: { connaissances: false, phototheque: true, lien: false },
    });
    const other = await makeFixture();
    const imported = await commitGenerated(other, parsed.bundle);
    const flags = (
      await owner.query<{ sources: unknown }>("SELECT sources FROM chat_links WHERE id=$1", [
        imported.result.projectId,
      ])
    ).rows[0]?.sources;
    expect(flags).toEqual({ connaissances: false, phototheque: true, lien: false });
    // Re-export after a native modification reflects the current state.
    await owner.query(
      "UPDATE chat_links SET label='Projet manuel R4 modifié' WHERE id=$1 AND organization_id=$2",
      [created.link.id, fixture.org],
    );
    const modified = await readProjectBundleExport(runtime, fixture.actor, created.link.id, {
      acknowledgeSensitiveContent: true,
    });
    expect(JSON.parse(modified.text).spec.project.label).toBe("Projet manuel R4 modifié");
    // Template package requirement is explicit when the target tenant lacks it.
    const requested = parseProjectBundle(
      JSON.stringify({
        ...JSON.parse(exported.text),
        spec: {
          ...(JSON.parse(exported.text) as { spec: Record<string, unknown> }).spec,
          dependencies: {
            ...(JSON.parse(exported.text) as { spec: { dependencies: Record<string, unknown> } })
              .spec.dependencies,
            templates: [
              {
                ref: "template-1",
                publisherId: "onirtech",
                key: "absent-r4",
                version: "1.0.0",
                manifestSha256: "a".repeat(64),
              },
            ],
          },
          project: {
            ...(JSON.parse(exported.text) as { spec: { project: Record<string, unknown> } }).spec
              .project,
            channels: {
              ...(
                JSON.parse(exported.text) as {
                  spec: { project: { channels: Record<string, unknown> } };
                }
              ).spec.project.channels,
              page: {
                ...(
                  JSON.parse(exported.text) as {
                    spec: { project: { channels: { page: Record<string, unknown> } } };
                  }
                ).spec.project.channels.page,
                templateRef: "template-1",
              },
            },
          },
        },
      }),
    );
    expect(requested.ok, JSON.stringify(requested)).toBe(true);
    if (!requested.ok) return;
    const otherDeps = projectPreviewDependencies(true, runtime);
    const sign = async (planHash: string) =>
      issueProjectPlanReceipt(sessionSecret(), {
        actor: other.actor,
        sessionId: other.session.id,
        planHash,
      });
    const first = await resolveProjectFinalPlan(
      otherDeps,
      other.actor,
      other.session.id,
      JSON.stringify({ bundle: requested.bundle, choices: [] }),
      new Map(),
      sign,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(
      first.draft.decisions.some(
        (d) => d.subject.kind === "template" && d.state !== "automatic" && d.state !== "selected",
      ) || JSON.stringify(first.draft.decisions).includes("template"),
    ).toBe(true);
  });
});

describe("V1 — readiness serveur, guidance et parité", () => {
  it("catalogue public shared sans owner : readiness prête, confirmée, parité serveur/domaine", async () => {
    const fixture = await makeFixture();
    const deps = orchestratorDependencies();
    await seedTemplate({
      org: fixture.org,
      key: "v1-public-catalogue",
      capabilities: ["messages", "theme"],
      identificationModes: ["anonymous", "contact"],
    });
    requests = [];
    const output = framingOutput({
      capabilities: ["website", "business_models", "lead_capture", "data_collection"],
      identificationMode: "anonymous",
      resourceIntents: [{ ref: "formations", kind: "model", label: "Formations" }],
      decisions: [
        { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
      ],
    });
    output.brief.orientation = "website";
    output.framing.orientations = ["website"];
    output.framing.criteria.requiredCapabilities = ["theme"];
    handler = respond(output, 100, 60, 40);
    const created = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      {
        request: "Catalogue public de formations administré par l'entreprise",
        orientation: "website",
      },
      "v1-public-catalogue-01",
    );
    expect(created.revision).not.toBeNull();
    expect(created.readiness).not.toBeNull();
    expect(created.readiness).toMatchObject({
      status: "ready_to_confirm",
      canConfirm: true,
      canPrepare: false,
      contradictions: [],
      missing: [],
    });
    expect(JSON.stringify(created.revision?.framing.decisions)).not.toContain('"owner"');
    const expected = computeCreationReadiness(
      {
        brief: created.revision!.brief,
        framing: created.revision!.framing,
        acceptedDeferred: created.revision!.acceptedDeferred,
        revision: { status: created.revision!.status },
      },
      created.revision!.framing.resourceIntents,
    );
    expect(created.readiness).toEqual(expected);
    const confirmed = await confirmProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: created.stateToken,
      revisionId: created.revision!.id,
      expectedRevision: created.revision!.number,
    });
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.readiness).toMatchObject({
      status: "ready_to_prepare",
      canConfirm: true,
      canPrepare: true,
    });
    const read = await getProjectCreation(deps, fixture.actor, created.flowId, fixture.session.id);
    expect(read.readiness).toEqual(confirmed.readiness);
    expect(requests).toHaveLength(1);
  });

  it("owner + registered valide : readiness prête puis préparable sans appel IA supplémentaire", async () => {
    const fixture = await makeFixture();
    const deps = orchestratorDependencies();
    await seedTemplate({
      org: fixture.org,
      key: "v1-owner-registered",
      capabilities: ["messages", "theme", "modelForm"],
      identificationModes: ["registered"],
    });
    requests = [];
    const output = framingOutput({
      capabilities: ["assistant", "data_collection", "registered_users"],
      identificationMode: "registered",
      resourceIntents: [
        { ref: "commandes", kind: "model", label: "Commandes" },
        { ref: "profil", kind: "model", label: "Profil" },
      ],
      decisions: [
        { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
        { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: true },
        { kind: "set_profile_model", modelRef: "profil" },
        { kind: "set_model_ownership", modelRef: "commandes", ownershipPolicy: "owner" },
        { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
      ],
    });
    handler = respond(output, 100, 60, 40);
    const created = await createProjectCreation(
      deps,
      fixture.actor,
      fixture.session,
      { request: "Espace client avec commandes privées par utilisateur" },
      "v1-owner-registered-01",
    );
    expect(created.readiness).toMatchObject({
      status: "ready_to_confirm",
      canConfirm: true,
      contradictions: [],
      missing: [],
    });
    const confirmed = await confirmProjectCreation(deps, fixture.actor, created.flowId, {
      expectedState: created.stateToken,
      revisionId: created.revision!.id,
      expectedRevision: created.revision!.number,
    });
    expect(confirmed.readiness?.canPrepare).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it("confirmation d'une révision legacy contradictoire : message compréhensible sans code technique", async () => {
    const fixture = await makeFixture();
    requests = [];
    const output = framingOutput({
      capabilities: ["assistant", "data_collection"],
      identificationMode: "anonymous",
      resourceIntents: [{ ref: "formations", kind: "model", label: "Formations" }],
      decisions: [
        { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
        { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
      ],
    });
    handler = respond(output, 90, 50, 40);
    const deps = pgProjectFramingDependencies(runtime);
    const framed = await frameProjectBrief(deps, fixture.actor, {
      sessionId: fixture.sessionId,
      request: "Catalogue public conflictuel synthétique",
      target: fixture.target,
    });
    // Révision legacy enregistrée avec owner + page anonyme : lisible, non confirmable.
    await owner.query(
      `UPDATE project_creation_revisions
          SET framing = jsonb_set(framing, '{decisions}', $1::jsonb),
              decisions = $1::jsonb
        WHERE organization_id=$2 AND id=$3`,
      [
        JSON.stringify([
          { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
          { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "owner" },
        ]),
        fixture.org,
        framed.revision.id,
      ],
    );
    let message = "";
    try {
      await confirmProjectCreationRevision(deps, fixture.actor, {
        sessionId: fixture.sessionId,
        revisionId: framed.revision.id,
        expectedRevision: framed.revision.revisionNumber,
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("Catalogue public ou espace privé");
    expect(message).not.toContain("decision.owner_requires_registered_page");
    expect(message).not.toContain("decision.");
    expect(requests).toHaveLength(1);
  });
});
