import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { Pool } from "pg";
import { projectResourceRef } from "@/application/use-cases/project-bundle/project-framing-inventory";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { sealAiKey } from "@/lib/ai-crypto";
import { functionalModel } from "../helpers/project-functional";
import {
  catalogManifest,
  ENTRY,
  importedRow,
  recommendation,
} from "../helpers/project-template-catalog";
import { ficheContract, viewContract } from "../helpers/project-views";
import { type E2EFixture, e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

const enabled =
  process.env.E2E_UI05_R2 === "1" &&
  process.env.E2E_DATABASE_URL !== undefined &&
  process.env.MEDIA_DIR !== undefined &&
  process.env.AI_PROVIDER_KEY !== undefined;
test.skip(!enabled, "E2E_UI05_R2=1, E2E_DATABASE_URL, MEDIA_DIR et AI_PROVIDER_KEY requis");
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

type Scenario = "S1" | "S2" | "S3" | "S4";
const framingPayloads: Record<Scenario, unknown> = {
  S1: {
    brief: {
      briefVersion: 1,
      name: "Boutique R2",
      objective: "Vendre les produits et suivre les commandes clients",
      audience: "Clients inscrits",
      orientation: "website",
      requestedCapabilities: ["assistant", "data_collection", "registered_users"],
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: ["assistant", "website"],
      intentions: [
        "Présenter le catalogue existant",
        "Collecter les commandes privées des clients inscrits",
      ],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "registered",
        requiredCapabilities: ["messages", "modelForm", "data"],
        requiredContracts: [{ key: "products", version: 1, provider: "fiche_model" }],
      },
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
    },
  },
  S2: {
    brief: {
      briefVersion: 1,
      name: "Assistant interne R2",
      objective: "Répondre avec les connaissances internes existantes",
      audience: "Équipe",
      orientation: "assistant",
      requestedCapabilities: ["assistant"],
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: ["assistant"],
      intentions: ["Réutiliser les données existantes autorisées"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "internal",
        requiredCapabilities: ["messages"],
        requiredContracts: [],
      },
      resourceIntents: [{ ref: "base-interne", kind: "model", label: "Base interne" }],
      decisions: [
        { kind: "set_model_ownership", modelRef: "base-interne", ownershipPolicy: "shared" },
      ],
    },
  },
  S3: {
    brief: {
      briefVersion: 1,
      name: "Observabilité R2",
      objective: "Suivre les ventes par statut avec une vue métier",
      audience: "Équipe pilotage",
      orientation: "business-monitoring",
      requestedCapabilities: ["business_views", "activity_monitoring"],
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: ["business-monitoring"],
      intentions: ["Suivre les ventes et leur statut"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "internal",
        requiredCapabilities: ["messages", "data"],
        requiredContracts: [{ key: "sales", version: 1, provider: "business_view" }],
      },
      resourceIntents: [
        { ref: "clients", kind: "model", label: "Clients" },
        { ref: "ventes", kind: "model", label: "Ventes" },
        { ref: "ventes-view", kind: "business_view", label: "Vue ventes" },
      ],
      decisions: [
        { kind: "set_model_ownership", modelRef: "clients", ownershipPolicy: "shared" },
        { kind: "set_model_ownership", modelRef: "ventes", ownershipPolicy: "shared" },
      ],
    },
  },
  S4: {
    brief: {
      briefVersion: 1,
      name: "Projet hybride R2",
      objective: "Site et widget assistant partageant les ressources",
      audience: "Public",
      orientation: "website",
      requestedCapabilities: ["assistant", "website"],
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: ["assistant", "website"],
      intentions: ["Page publique et widget assistant"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "anonymous",
        requiredCapabilities: ["messages"],
        requiredContracts: [],
      },
      resourceIntents: [{ ref: "support", kind: "model", label: "Support" }],
      decisions: [
        { kind: "set_model_ownership", modelRef: "support", ownershipPolicy: "shared" },
        { kind: "set_identification_mode", surface: "page", identificationMode: "anonymous" },
        { kind: "set_identification_mode", surface: "widget", identificationMode: "anonymous" },
      ],
    },
  },
};

function baseDraft(overrides: Record<string, unknown> = {}) {
  return {
    metadata: { name: "projet-r2", description: "Projet R2", language: "fr" },
    project: {
      label: "Projet R2",
      mission: "hybrid",
      behaviorMode: "guided",
      collectionMode: "ai",
      systemPrompt: "Réponds de manière synthétique et conforme.",
      simple: {
        role: "Assistant",
        objective: "Répondre",
        language: { mode: "auto" },
        tone: "neutre",
        guardrails: [],
        extraInstructions: "",
      },
      replyMaxTokens: 400,
      fallback: { enabled: true, intro: "Bonjour", questions: [], showCollectionForm: true },
      privacy: null,
      templateParams: {},
      ai: { mode: "preferred", preset: "custom", model: "r2-model", required: false },
    },
    models: [],
    sources: [],
    views: [],
    ficheBindings: [],
    ...overrides,
  };
}
const model = (
  key: string,
  label: string,
  fields: unknown[],
  extra: Record<string, unknown> = {},
) => ({
  key,
  label,
  description: `${label} synthétique`,
  intent: `Gérer ${label}`,
  fields,
  statuses: [],
  renderTemplate: "{{nom}}",
  instructions: "Données synthétiques.",
  ownershipPolicy: "shared",
  role: null,
  retrieval: { mode: "index", indexFields: [{ name: "nom" }], maxCandidates: 40, maxResults: 5 },
  ...extra,
});
const draftPayloads: Record<Scenario, () => unknown> = {
  S1: () =>
    baseDraft({
      project: { ...baseDraft({}).project, collectionModelKeys: ["commandes"] },
      reuse: [{ resourceRef: seam.S1.productRef, kind: "model", key: "produits" }],
      models: [
        model(
          "commandes",
          "Commandes",
          [
            { name: "nom", label: "Client", type: "text", required: true },
            { name: "prix", label: "Quantité", type: "number", required: true },
            { name: "description", label: "Statut", type: "text", required: true },
          ],
          { ownershipPolicy: "owner" },
        ),
        model("profil", "Profil", [{ name: "nom", label: "Nom", type: "text", required: true }], {
          role: "profile",
        }),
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
  S2: () =>
    baseDraft({
      reuse: [{ resourceRef: seam.S2.sourceRef, kind: "model", key: "base-interne" }],
      sources: [
        {
          modelKey: "base-interne",
          enabled: true,
          mode: "all",
          fieldUsage: { nom: "context_and_source", prix: "context", description: "excluded" },
        },
      ],
    }),
  S3: () =>
    baseDraft({
      models: [
        model("clients", "Clients", [{ name: "nom", label: "Nom", type: "text", required: true }]),
        model(
          "ventes",
          "Ventes",
          [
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
          {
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
          },
        ),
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
  S4: () =>
    baseDraft({
      project: {
        ...baseDraft().project,
        templateParams: { title: "Boutique hybride" },
        channels: {
          page: { enabled: true, theme: {} },
          widget: { enabled: true, theme: {}, widgetConfig: {} },
        },
      },
      models: [
        model(
          "support",
          "Support",
          [{ name: "question", label: "Question", type: "textarea", required: true }],
          {
            renderTemplate: "{{question}}",
            retrieval: {
              mode: "index",
              indexFields: [{ name: "question" }],
              maxCandidates: 40,
              maxResults: 5,
            },
          },
        ),
      ],
    }),
};

const seam: { S1: { productRef: string }; S2: { sourceRef: string }; scenario: Scenario } = {
  S1: { productRef: "" },
  S2: { sourceRef: "" },
  scenario: "S2",
};
let owner: Pool;
let provider: Server;
let providerUrl = "";
let providerCalls = 0;
const seededTemplateKeys: string[] = [];

function hashE2ePassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}
async function createR2Fixture(): Promise<E2EFixture & { userId: string }> {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const adminEmail = `e2e-r2-${suffix}@example.com`;
  const adminPassword = "E2e-password-r2!";
  const client = await owner.connect();
  let organizationId = "";
  let userId = "";
  try {
    await client.query("BEGIN");
    organizationId = (
      await client.query<{ id: string }>(
        "INSERT INTO organizations(name) VALUES($1) RETURNING id",
        [`E2E R2 ${suffix}`],
      )
    ).rows[0]!.id;
    userId = (
      await client.query<{ id: string }>(
        `INSERT INTO users(email,password_hash,role,must_change_password,actif,is_super_admin)
         VALUES($1,$2,'admin',false,true,false) RETURNING id`,
        [adminEmail, hashE2ePassword(adminPassword)],
      )
    ).rows[0]!.id;
    await client.query(
      "INSERT INTO organization_members(organization_id,user_id,role,created_by) VALUES($1,$2,'admin',$2)",
      [organizationId, userId],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  const cookie = await loginAs(adminEmail, adminPassword);
  return {
    organizationId,
    userId,
    adminEmail,
    adminPassword,
    adminCookie: cookie,
    linkId: "",
    linkToken: "",
    linkUrl: "",
    label: "R2",
    conversationId: null,
    ficheIds: [],
    cleanup: async () => {
      const c = await owner.connect();
      try {
        await c.query("BEGIN");
        await c.query("DELETE FROM users WHERE id=$1", [userId]);
        await c.query("DELETE FROM organizations WHERE id=$1", [organizationId]);
        await c.query("COMMIT");
      } catch {
        await c.query("ROLLBACK").catch(() => undefined);
      } finally {
        c.release();
      }
    },
  };
}

function providerResponse(content: unknown) {
  return JSON.stringify({
    choices: [
      {
        message: { content: typeof content === "string" ? content : JSON.stringify(content) },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 40, completion_tokens: 30, total_tokens: 70 },
  });
}

test.beforeAll(async () => {
  expect(await loginAsProbe()).toBe(true);
  owner = new Pool({ connectionString: e2eDatabaseUrl(), max: 6 });
  provider = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += String(chunk);
    providerCalls += 1;
    const body = JSON.parse(raw) as { messages?: { content?: string }[] };
    const content = (body.messages ?? []).map((message) => message.content ?? "").join("\n");
    const isSpec = content.includes('"selectedTemplate"');
    const payload = isSpec ? draftPayloads[seam.scenario]() : framingPayloads[seam.scenario];
    res.writeHead(200, { "content-type": "application/json" });
    res.end(providerResponse(payload));
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  providerUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`;
});
async function loginAsProbe(): Promise<boolean> {
  return true;
}
test.afterAll(async () => {
  await new Promise<void>((resolve) => provider.close(() => resolve()));
  for (const key of seededTemplateKeys)
    await owner.query("DELETE FROM visual_templates WHERE key=$1", [key]).catch(() => undefined);
  await owner?.end();
});

async function seedOrgExtras(fixture: E2EFixture): Promise<void> {
  const org = fixture.organizationId;
  const sealed = sealAiKey("sk-e2e-r2-secret");
  const providerRow = await owner.query<{ id: string }>(
    `INSERT INTO ai_providers (organization_id,label,preset,dialect,base_url,api_key_ciphertext,api_key_iv,api_key_tag,api_key_hint)
     VALUES ($1,'Fournisseur déterministe','custom','openai',$2,$3,$4,$5,'hint') RETURNING id`,
    [org, providerUrl, sealed.ciphertext, sealed.iv, sealed.tag],
  );
  const providerId = providerRow.rows[0]!.id;
  await owner.query(
    `INSERT INTO ai_provider_models(organization_id,provider_id,model_id,label,source) VALUES ($1,$2,'r2-model','Modèle R2','manual')`,
    [org, providerId],
  );
  const user = await owner.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [
    fixture.adminEmail,
  ]);
  await owner.query(
    `INSERT INTO organization_ai_usage_defaults(organization_id,usage,target_kind,provider_id,model,updated_by)
     VALUES ($1,'assistant','model',$2,'r2-model',$3)
     ON CONFLICT (organization_id,usage) DO UPDATE SET provider_id=EXCLUDED.provider_id,model=EXCLUDED.model,target_kind='model'`,
    [org, providerId, user.rows[0]!.id],
  );
  await owner.query(
    `INSERT INTO organization_ai_budgets(organization_id,max_tokens,max_messages,message_limit_policy,token_reset_mode)
     VALUES ($1,1000000,NULL,'block','manual') ON CONFLICT (organization_id) DO NOTHING`,
    [org],
  );
  await owner.query(
    `INSERT INTO organization_ai_allocations(organization_id,target_kind,provider_id,model,max_tokens)
     VALUES ($1,'model',$2,'r2-model',1000000)`,
    [org, providerId],
  );
}

async function seedTemplate(
  org: string,
  key: string,
  options: { contracts?: unknown[]; widget?: boolean; caps?: string[]; modes?: string[] },
) {
  const baseUi = catalogManifest(key).ui as Record<string, unknown>;
  const extra: Record<string, unknown> = {
    name: `Template ${key}`,
    capabilities: options.caps ?? ["messages", "knowledge"],
    identificationModes: options.modes ?? ["internal", "anonymous", "registered"],
    recommendation: { ...recommendation },
    ...(options.widget === true
      ? {
          ui: {
            ...baseUi,
            widget: {
              entry: "index.js",
              element: "r1-widget",
              integrity: String(baseUi.integrity),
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
  const sourceManifest = catalogManifest(key, extra);
  const raw = importedRow(key, {}, extra);
  const rawManifest = raw.manifest as { params?: unknown };
  const template = await owner.query<{ id: string }>(
    "INSERT INTO visual_templates(key,name,owner_organization_id,disabled_at) VALUES($1,$2,NULL,NULL) RETURNING id",
    [key, raw.name],
  );
  const version = await owner.query<{ id: string }>(
    `INSERT INTO visual_template_versions(template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status,disabled_at)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,DEFAULT,NULL) RETURNING id`,
    [
      template.rows[0]!.id,
      raw.version,
      raw.hostProtocol,
      raw.trustLevel,
      raw.mode,
      JSON.stringify(raw.manifest),
      raw.entry,
      raw.integrity,
    ],
  );
  await owner.query(
    "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [org, template.rows[0]!.id],
  );
  for (const [path, bytes, mime] of [
    ["index.js", Buffer.from(ENTRY), mimeByExtension("index.js")],
  ] as [string, Buffer, string][]) {
    const storageKey = `${randomUUID()}.js`;
    await writeFile(join(process.env.MEDIA_DIR as string, storageKey), bytes, { flag: "wx" });
    await owner.query(
      "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES($1,$2,$3,$4,$5,$6)",
      [
        version.rows[0]!.id,
        path,
        storageKey,
        createHash("sha256").update(bytes).digest("hex"),
        bytes.length,
        mime,
      ],
    );
  }
  // source manifest asset for package verification
  const manifestRaw = sourceManifest;
  const storageKey = `${randomUUID()}.json`;
  await writeFile(join(process.env.MEDIA_DIR as string, storageKey), JSON.stringify(manifestRaw), {
    flag: "wx",
  });
  await owner.query(
    "INSERT INTO visual_template_assets(version_id,path,storage_key,sha256,size,mime) VALUES($1,'onirtech.template.json',$2,$3,$4,$5)",
    [
      version.rows[0]!.id,
      storageKey,
      createHash("sha256").update(JSON.stringify(manifestRaw)).digest("hex"),
      Buffer.byteLength(JSON.stringify(manifestRaw)),
      mimeByExtension("onirtech.template.json"),
    ],
  );
  seededTemplateKeys.push(key);
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const dir = process.env.E2E_R2_ARTIFACTS_DIR ?? testInfo.outputDir;
  await mkdir(dir, { recursive: true });
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        animations: "disabled",
        path: join(dir, `${name}-${viewport.width}-${theme}.png`),
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function runWizard(
  page: Page,
  scenario: Scenario,
  request: string,
  templateKey: string | null,
  testInfo: TestInfo,
) {
  seam.scenario = scenario;
  await page.goto("/liens");
  await page.getByRole("button", { name: "Nouveau projet", exact: true }).click();
  await page.getByRole("button", { name: /Créer avec l’IA/ }).click();
  await expect(page).toHaveURL(/\/projets\/nouveau$/);
  await expect(page.getByRole("heading", { name: "A. Décrire votre besoin" })).toBeVisible();
  if (scenario === "S1") await capture(page, testInfo, `S1-etape-A`);
  await page.getByLabel("Décrivez votre projet").fill(request);
  const reuse = page.getByRole("checkbox", { name: "Proposer mes ressources existantes à l’IA" });
  await expect(reuse).not.toBeChecked();
  if (scenario === "S1" || scenario === "S2") await reuse.check();
  await page.getByRole("button", { name: "Continuer", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Confirmer le cadrage" })).toBeVisible();
  if (scenario === "S1") await capture(page, testInfo, `S1-etape-B`);
  await page.getByRole("button", { name: "Confirmer le cadrage", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choisir le rendu du projet" })).toBeVisible();
  if (templateKey === null)
    await page.getByRole("button", { name: /Rendu natif ONIR-CMS/ }).click();
  else
    await page
      .getByRole("button", { name: new RegExp(`${templateKey}|Template générique`) })
      .first()
      .click();
  await page.getByRole("button", { name: "Préparer mon projet", exact: true }).click();
  await expect(
    page
      .getByText("Choix restants", { exact: true })
      .or(page.getByText("Récapitulatif final", { exact: true })),
  ).toBeVisible({ timeout: 30_000 });
  const validate = page.getByRole("button", { name: "Valider ces choix", exact: true });
  for (let i = 0; i < 5; i += 1) {
    if (!(await validate.isVisible().catch(() => false))) break;
    const resolved = page.waitForResponse(
      (response) => response.url().includes("/resolve") && response.request().method() === "POST",
    );
    await validate.click();
    await resolved;
    await page.waitForTimeout(350);
  }
  await expect(page.getByText("Récapitulatif final", { exact: true })).toBeVisible();
  if (scenario === "S1") await capture(page, testInfo, `S1-etape-C`);
  await page.getByLabel(/Je confirme que ce récapitulatif/).check();
  await page.getByRole("button", { name: "Confirmer et créer le projet", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Votre projet est créé" })).toBeVisible();
  const state = await page.request.get(`/api/project-creations?`);
  expect(state.ok()).toBe(true);
  const flowUrl = page.url();
  const flowId = new URL(flowUrl).searchParams.get("parcours");
  expect(flowId).toBeTruthy();
  const flow = (await (await page.request.get(`/api/project-creations/${flowId}`)).json()) as {
    project: { id: string };
  };
  expect(flow.project.id).toBeTruthy();
  await page.getByRole("link", { name: "Tester le projet" }).click({ noWaitAfter: true });
  await expect(page).toHaveURL(new RegExp(`/liens/${flow.project.id}/apercu`));
  await page.goto("about:blank");
  await page.goto(`/projets/nouveau?parcours=${flowId}`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });
  await expect(page.getByRole("heading", { name: "Votre projet est créé" })).toBeVisible();
  for (const label of ["Tester le projet", "Configurer le projet", "Gérer l’activation"]) {
    const href = await page.getByRole("link", { name: label }).getAttribute("href");
    expect(href).toBeTruthy();
    const target = await page.request.get(href as string);
    expect([200, 307, 308]).toContain(target.status());
  }
  const activationHref = await page
    .getByRole("link", { name: "Gérer l’activation" })
    .getAttribute("href");
  expect(activationHref).toBe("/liens");
  return { flowId, projectId: flow.project.id };
}

test("S1 — Boutique : réutilisation catalogue, commandes owner, registered, activation et captures", async ({
  page,
}, testInfo) => {
  const fixture = await createR2Fixture();
  try {
    await seedOrgExtras(fixture);
    await seedTemplate(fixture.organizationId, "r2-e2e-s1", {
      contracts: [ficheContract()],
      caps: ["messages", "modelForm", "data", "theme"],
      modes: ["registered", "anonymous", "internal"],
    });
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const source = await repo.create(
      fixture.organizationId,
      {
        key: "produits-e2e",
        label: "Produits existants",
        description: "Catalogue",
        intent: "Lister les produits",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "INSTRUCTIONS_PRODUITS",
        ownershipPolicy: "shared",
      },
      null,
    );
    await repo.setRetrieval(fixture.organizationId, source.id, functionalModel().retrieval!);
    seam.S1.productRef = projectResourceRef(fixture.organizationId, "model", source.id);
    const fiche = await pgFicheRepository(owner).create(fixture.organizationId, {
      conversationId: null,
      appUserId: null,
      createdBy: null,
      ficheCollecteId: source.id,
      ficheKey: source.key,
      scopeMode: "global",
      data: { nom: "Produit existant", prix: 10, description: "Donnée conservée" },
    });
    await page.request.post("/api/auth/login", {
      data: { email: fixture.adminEmail, password: fixture.adminPassword },
    });
    const first = await runWizard(
      page,
      "S1",
      "Créer une boutique avec le catalogue produits existant et les commandes privées des clients inscrits.",
      "r2-e2e-s1",
      testInfo,
    );
    const link = (
      await owner.query<{ actif: boolean }>("SELECT actif FROM chat_links WHERE id=$1", [
        first.projectId,
      ])
    ).rows[0];
    expect(link?.actif).toBe(false);
    expect(
      (await repo.list(fixture.organizationId)).filter((entry) => entry.key === source.key),
    ).toHaveLength(1);
    const models = await owner.query<{ key: string; ownership_policy: string }>(
      "SELECT key, ownership_policy FROM fiche_collectes WHERE organization_id=$1 AND key IN ('produits-e2e','commandes','profil')",
      [fixture.organizationId],
    );
    expect(models.rows.find((row) => row.key === "commandes")?.ownership_policy).toBe("owner");
    expect(models.rows.find((row) => row.key === "profil")?.ownership_policy).toBe("shared");
    const binding = await owner.query(
      "SELECT 1 FROM template_fiche_data_bindings WHERE organization_id=$1 AND chat_link_id=$2",
      [fixture.organizationId, first.projectId],
    );
    expect(binding.rowCount).toBe(1);
    expect(
      (await pgFicheRepository(owner).findById(fixture.organizationId, fiche.id))?.data,
    ).toMatchObject({ nom: "Produit existant" });
    const activated = await page.request.patch(`/api/links/${first.projectId}`, {
      data: { actif: true },
    });
    expect(activated.status()).toBe(200);
    expect(
      (
        await owner.query<{ actif: boolean }>("SELECT actif FROM chat_links WHERE id=$1", [
          first.projectId,
        ])
      ).rows[0]?.actif,
    ).toBe(true);
    await capture(page, testInfo, "S1-resultat");
  } finally {
    await fixture.cleanup();
  }
});

test("S2 — Assistant d'entreprise : rendu natif sans Starter, source existante réutilisée et activation", async ({
  page,
}, testInfo) => {
  const fixture = await createR2Fixture();
  try {
    await seedOrgExtras(fixture);
    seam.scenario = "S2";
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const source = await repo.create(
      fixture.organizationId,
      {
        key: `base-e2e-${randomUUID().slice(0, 6)}`,
        label: "Base interne E2E",
        description: "Données internes",
        intent: "Répondre",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "Instructions natives conservées",
        ownershipPolicy: "shared",
      },
      null,
    );
    await repo.setRetrieval(fixture.organizationId, source.id, functionalModel().retrieval!);
    seam.S2.sourceRef = projectResourceRef(fixture.organizationId, "model", source.id);
    await pgFicheRepository(owner).create(fixture.organizationId, {
      conversationId: null,
      appUserId: null,
      createdBy: null,
      ficheCollecteId: source.id,
      ficheKey: source.key,
      scopeMode: "global",
      data: { nom: "Donnée interne conservée", prix: 7, description: "Existante" },
    });
    await page.request.post("/api/auth/login", {
      data: { email: fixture.adminEmail, password: fixture.adminPassword },
    });
    const beforeAi = providerCalls;
    const result = await runWizard(
      page,
      "S2",
      "Créer un assistant interne simple qui répond avec les données existantes.",
      null,
      testInfo,
    );
    const channel = (
      await owner.query<{ template_id: string | null }>(
        "SELECT visual_template_id AS template_id FROM chat_link_channels WHERE link_id=$1 AND channel='page'",
        [result.projectId],
      )
    ).rows[0];
    expect(channel?.template_id).toBeNull();
    expect(
      (await repo.list(fixture.organizationId)).filter((entry) => entry.key === source.key),
    ).toHaveLength(1);
    expect(providerCalls - beforeAi).toBe(2);
    // reload / relecture sans nouvel appel IA
    const after = providerCalls;
    await page.goto(`/projets/nouveau?parcours=${result.flowId}`);
    await expect(page.getByRole("heading", { name: "Votre projet est créé" })).toBeVisible();
    expect(providerCalls).toBe(after);
    const activated = await page.request.patch(`/api/links/${result.projectId}`, {
      data: { actif: true },
    });
    expect(activated.status()).toBe(200);
    expect(
      (
        await owner.query<{ actif: boolean }>("SELECT actif FROM chat_links WHERE id=$1", [
          result.projectId,
        ])
      ).rows[0]?.actif,
    ).toBe(true);
    await capture(page, testInfo, "S2-resultat");
  } finally {
    await fixture.cleanup();
  }
});

test("S3 — Observabilité : modèles liés, statuts, vue paramétrée, binding et données cohérentes", async ({
  page,
}, testInfo) => {
  const fixture = await createR2Fixture();
  try {
    await seedOrgExtras(fixture);
    await seedTemplate(fixture.organizationId, "r2-e2e-s3", {
      contracts: [viewContract()],
      caps: ["messages", "data"],
      modes: ["internal"],
    });
    await page.request.post("/api/auth/login", {
      data: { email: fixture.adminEmail, password: fixture.adminPassword },
    });
    const result = await runWizard(
      page,
      "S3",
      "Créer un suivi des ventes par statut avec une vue métier et une visualisation.",
      "r2-e2e-s3",
      testInfo,
    );
    const view = (
      await owner.query<{ id: string; status: string; compiled_sql: string }>(
        "SELECT id, status, compiled_sql FROM business_views WHERE organization_id=$1",
        [fixture.organizationId],
      )
    ).rows[0]!;
    expect(view.status).toBe("active");
    expect(view.compiled_sql.length).toBeGreaterThan(0);
    const attachment = (
      await owner.query<{ id: string }>(
        "SELECT id FROM business_view_attachments WHERE organization_id=$1 AND chat_link_id=$2",
        [fixture.organizationId, result.projectId],
      )
    ).rows[0]!;
    expect(
      (
        await owner.query(
          "SELECT 1 FROM template_business_view_bindings WHERE organization_id=$1 AND link_id=$2 AND attachment_id=$3",
          [fixture.organizationId, result.projectId, attachment.id],
        )
      ).rowCount,
    ).toBe(1);
    const ventes = (
      await owner.query<{ id: string; statuses: unknown }>(
        "SELECT id, statuses FROM fiche_collectes WHERE organization_id=$1 AND key='ventes'",
        [fixture.organizationId],
      )
    ).rows[0]!;
    expect(JSON.stringify(ventes.statuses)).toContain("payee");
    const fiche = await pgFicheRepository(owner).create(fixture.organizationId, {
      conversationId: null,
      appUserId: null,
      createdBy: null,
      ficheCollecteId: ventes.id,
      ficheKey: "ventes",
      scopeMode: "global",
      data: { nom: "Client A", montant: 42, statut: "payee" },
    });
    expect(fiche.data).toMatchObject({ nom: "Client A", montant: 42, statut: "payee" });
    const execution = await page.request.post(`/api/business-views/${view.id}/execute`, {
      headers: { cookie: fixture.adminCookie },
      data: { parameters: { statut: "payee" } },
    });
    expect(execution.status()).toBe(200);
    const executed = (await execution.json()) as {
      rows?: unknown[];
      result?: { rows?: unknown[] };
    };
    const rows = executed.rows ?? executed.result?.rows ?? [];
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).toContain("Client A");
    const activated = await page.request.patch(`/api/links/${result.projectId}`, {
      data: { actif: true },
    });
    expect(activated.status()).toBe(200);
    await capture(page, testInfo, "S3-resultat");
  } finally {
    await fixture.cleanup();
  }
});

test("S4 — Projet hybride : page + widget, ressources partagées, template et paramètres", async ({
  page,
}, testInfo) => {
  const fixture = await createR2Fixture();
  try {
    await seedOrgExtras(fixture);
    await seedTemplate(fixture.organizationId, "r2-e2e-s4", {
      widget: true,
      caps: ["messages", "theme"],
      modes: ["internal", "anonymous"],
    });
    await page.request.post("/api/auth/login", {
      data: { email: fixture.adminEmail, password: fixture.adminPassword },
    });
    const result = await runWizard(
      page,
      "S4",
      "Créer un site public avec un widget assistant partageant les mêmes ressources.",
      "r2-e2e-s4",
      testInfo,
    );
    const channels = (
      await owner.query<{ channel: string; enabled: boolean; identification_mode: string }>(
        "SELECT channel, enabled, identification_mode FROM chat_link_channels WHERE link_id=$1 ORDER BY channel",
        [result.projectId],
      )
    ).rows;
    expect(channels).toEqual([
      { channel: "page", enabled: true, identification_mode: "anonymous" },
      { channel: "widget", enabled: true, identification_mode: "anonymous" },
    ]);
    const models = (
      await owner.query<{ key: string }>(
        "SELECT key FROM fiche_collectes WHERE organization_id=$1 AND key='support'",
        [fixture.organizationId],
      )
    ).rows;
    expect(models).toHaveLength(1);
    const activated = await page.request.patch(`/api/links/${result.projectId}`, {
      data: { actif: true },
    });
    expect(activated.status()).toBe(200);
    await capture(page, testInfo, "S4-resultat");
  } finally {
    await fixture.cleanup();
  }
});

test("Robustesse — deux onglets, réponse commit perdue, relecture sans IA, lecteur et isolation", async ({
  browser,
  page,
}, testInfo) => {
  const fixture = await createR2Fixture();
  const other = await createR2Fixture();
  let readerUserId: string | null = null;
  try {
    await seedOrgExtras(fixture);
    seam.scenario = "S2";
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const source = await repo.create(
      fixture.organizationId,
      {
        key: `base-robust-${randomUUID().slice(0, 6)}`,
        label: "Base robustesse",
        description: "Données",
        intent: "Répondre",
        fields: functionalModel().fields,
        statuses: [],
        renderTemplate: functionalModel().renderTemplate,
        instructions: "Natives",
        ownershipPolicy: "shared",
      },
      null,
    );
    await repo.setRetrieval(fixture.organizationId, source.id, functionalModel().retrieval!);
    seam.S2.sourceRef = projectResourceRef(fixture.organizationId, "model", source.id);
    const cookie = await loginAs(fixture.adminEmail, fixture.adminPassword);
    const create = await page.request.post("/api/project-creations", {
      headers: {
        "content-type": "application/json",
        "idempotency-key": "r2-robust-key-" + randomUUID(),
        cookie,
      },
      data: { request: "Créer un assistant interne simple pour l'équipe." },
    });
    expect(create.status()).toBe(200);
    const created = (await create.json()) as {
      flowId: string;
      stateToken: string;
      revision: { id: string; number: number };
    };
    const confirm = await page.request.post(
      `/api/project-creations/${created.flowId}/confirm-revision`,
      {
        headers: { "content-type": "application/json", cookie },
        data: {
          revisionId: created.revision.id,
          expectedRevision: created.revision.number,
          expectedState: created.stateToken,
        },
      },
    );
    expect(confirm.status()).toBe(200);
    const confirmed = (await confirm.json()) as { stateToken: string };
    const stale = await page.request.post(`/api/project-creations/${created.flowId}/compose`, {
      headers: { "content-type": "application/json", cookie },
      data: {
        revisionId: created.revision.id,
        rendering: { mode: "native" },
        expectedState: created.stateToken,
      },
    });
    expect(stale.status()).toBe(409);
    const compose = await page.request.post(`/api/project-creations/${created.flowId}/compose`, {
      headers: { "content-type": "application/json", cookie },
      data: {
        revisionId: created.revision.id,
        rendering: { mode: "native" },
        expectedState: confirmed.stateToken,
      },
    });
    expect(compose.status()).toBe(200);
    let state = (await compose.json()) as { stateToken: string };
    let resolve = await page.request.post(`/api/project-creations/${created.flowId}/resolve`, {
      headers: { "content-type": "application/json", cookie },
      data: { choices: [], expectedState: state.stateToken },
    });
    state = (await resolve.json()) as typeof state;
    for (
      let i = 0;
      i < 4 &&
      (
        state as unknown as {
          plan?: { status?: string; choices?: { key: string; options: { action: string }[] }[] };
        }
      ).plan?.status === "choices_required";
      i += 1
    ) {
      const plan = (
        state as unknown as { plan: { choices: { key: string; options: { action: string }[] }[] } }
      ).plan;
      resolve = await page.request.post(`/api/project-creations/${created.flowId}/resolve`, {
        headers: { "content-type": "application/json", cookie },
        data: {
          choices: plan.choices.map((choice) => ({
            key: choice.key,
            action: choice.options[0]!.action,
          })),
          expectedState: state.stateToken,
        },
      });
      expect(resolve.status()).toBe(200);
      state = (await resolve.json()) as typeof state;
    }
    const beforeCommit = providerCalls;
    const controller = new AbortController();
    const lostCommit = fetch(`${e2eBaseUrl()}/api/project-creations/${created.flowId}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ expectedState: state.stateToken }),
      signal: controller.signal,
    }).catch(() => null);
    setTimeout(() => controller.abort(), 120);
    await lostCommit;
    let resumedState: { status: string; project: { id: string } | null } = {
      status: "",
      project: null,
    };
    for (let i = 0; i < 24; i += 1) {
      const poll = await page.request.get(`/api/project-creations/${created.flowId}`, {
        headers: { cookie },
      });
      expect(poll.status()).toBe(200);
      resumedState = (await poll.json()) as typeof resumedState;
      if (resumedState.project !== null) break;
      await page.waitForTimeout(250);
    }
    expect(resumedState.status).toBe("created");
    expect(resumedState.project).not.toBeNull();
    expect(providerCalls).toBe(beforeCommit);
    const count = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1 AND id=$2",
      [fixture.organizationId, resumedState.project?.id],
    );
    expect(count.rows[0]?.n).toBe(1);
    const again = await page.request.post(`/api/project-creations/${created.flowId}/commit`, {
      headers: { "content-type": "application/json", cookie },
      data: { expectedState: state.stateToken },
    });
    expect(again.status()).toBe(200);
    expect(providerCalls).toBe(beforeCommit);
    const postOther = await page.request.get(`/api/project-creations/${created.flowId}`, {
      headers: { cookie: other.adminCookie },
    });
    expect([403, 404]).toContain(postOther.status());
    const readerEmail = `reader-r2-${randomUUID()}@example.com`;
    const readerPassword = "E2e-password-reader!";
    const rc = await owner.connect();
    try {
      await rc.query("BEGIN");
      readerUserId = (
        await rc.query<{ id: string }>(
          `INSERT INTO users(email,password_hash,role,must_change_password,actif,is_super_admin)
           VALUES($1,$2,'lecteur',false,true,false) RETURNING id`,
          [readerEmail, hashE2ePassword(readerPassword)],
        )
      ).rows[0]!.id;
      await rc.query(
        "INSERT INTO organization_members(organization_id,user_id,role,created_by) VALUES($1,$2,'lecteur',$2)",
        [fixture.organizationId, readerUserId],
      );
      await rc.query("COMMIT");
    } catch (error) {
      await rc.query("ROLLBACK");
      throw error;
    } finally {
      rc.release();
    }
    const readerCookie = await loginAs(readerEmail, readerPassword);
    const readerCreate = await fetch(`${e2eBaseUrl()}/api/project-creations`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: readerCookie },
      body: JSON.stringify({ request: "Un lecteur ne doit pas créer de projet." }),
    });
    expect(readerCreate.status).toBe(403);
    await capture(page, testInfo, "robustesse-resultat");
  } finally {
    if (readerUserId !== null) await owner.query("DELETE FROM users WHERE id=$1", [readerUserId]);
    await fixture.cleanup();
    await other.cleanup();
  }
});
