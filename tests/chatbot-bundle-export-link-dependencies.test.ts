import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { TemplateFicheBindingRepository } from "@/application/ports/template-fiche-data-repository";
import type {
  VisualTemplate,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import {
  exportChatbot,
  parseExportOptions,
} from "@/application/use-cases/chatbot-bundle/export-chatbot";
import type { ConfigurationGraphReader } from "@/application/use-cases/chatbot-bundle/export-configuration-graph";
import {
  exportLinkDependencies,
  type LinkDependencyReaders,
} from "@/application/use-cases/chatbot-bundle/export-link-dependencies";
import type {
  RecordExportOptions,
  RecordExportReader,
} from "@/application/use-cases/chatbot-bundle/export-record-data";
import { exportTemplateBindings } from "@/application/use-cases/chatbot-bundle/export-template-bindings";
import {
  type ChatLink,
  channelsForLink,
  DEFAULT_CHAT_LINK_QUOTA,
  emptyChatLinkChannel,
} from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { WebhookAuth, WebhookEndpoint } from "@/domain/entities/webhook";
import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

const org = "4c1d7ea7-6acc-42b8-9c1a-9cb0c6729d45";
const admin: Actor = {
  id: "admin-internal",
  organizationId: org,
  role: "admin",
  isSuperAdmin: false,
};
const options = { includeAiPreference: true, includeWebhooks: true };
const date = "2026-12-09T00:00:00Z";
function fixture() {
  const template: VisualTemplate = {
    id: "template-internal",
    key: "starter",
    name: "Starter",
    description: "",
    author: "ONIRTECH",
    ownerOrganizationId: null,
    uploadedBy: null,
    disabledAt: null,
    disabledBy: null,
    disabledReason: null,
    createdBy: null,
    createdAt: date,
    updatedAt: date,
  };
  const version: VisualTemplateVersion = {
    id: "version-internal",
    templateId: template.id,
    version: "1.8.2",
    hostProtocol: "onirtech.template-host.v1",
    trustLevel: "official",
    mode: "web-component",
    entry: "index.js",
    integrity: "sha256-example",
    healthStatus: "ok",
    lastCheckedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorDetail: null,
    disabledAt: null,
    disabledBy: null,
    disabledReason: null,
    createdAt: date,
    manifest: {
      schemaVersion: 1,
      kind: "template",
      id: "starter",
      name: "Starter",
      description: "",
      version: "1.8.2",
      publisher: { id: "onirtech", name: "ONIRTECH", trustLevel: "official" },
      compatibility: { hostProtocol: "onirtech.template-host.v1" },
      ui: {
        mode: "web-component",
        entry: "index.js",
        integrity: "sha256-example",
        element: "onir-starter",
        shadowDom: "open",
      },
      capabilities: ["messages"],
      identificationModes: ["anonymous", "contact"],
      network: [],
      params: [],
      dataContracts: [],
    },
  };
  const page = {
    ...emptyChatLinkChannel("page", "standard"),
    enabled: true,
    identificationMode: "anonymous" as const,
    visualTemplateId: template.id,
    visualTemplateVersion: version.version,
    confidentialiteId: "policy-internal",
    visualTemplateParams: {
      title: "Hôtel",
    } as import("@/domain/template-params").TemplateParamValues,
  };
  const widget = { ...page, channel: "widget" as const, enabled: false };
  const link: ChatLink = {
    id: "link-internal",
    organizationId: org,
    label: "Hôtel",
    type: "standard",
    surface: "page",
    identificationMode: "anonymous",
    appUserId: null,
    createdBy: "creator-internal",
    actif: true,
    expiresAt: null,
    sources: {} as ChatLink["sources"],
    confidentialiteId: page.confidentialiteId,
    userStateEnabled: false,
    visualTemplateId: template.id,
    visualTemplateVersion: version.version,
    visualTemplateConfig: {},
    visualTemplateParams: {},
    widgetConfig: {},
    channels: { page, widget },
    aiProviderId: "provider-internal",
    aiModel: "deepseek-flash",
    visitCount: 50,
    lastVisitAt: date,
    quotas: { ...DEFAULT_CHAT_LINK_QUOTA, maxFiches: 20, fichesGenerated: 5, tokensUsed: 100 },
    createdAt: date,
  };
  const hook: WebhookEndpoint = {
    id: "hook-internal",
    organizationId: org,
    chatLinkId: link.id,
    ficheKey: "reservation-demo",
    name: "Réservation",
    description: "",
    enabled: true,
    httpMethod: "POST",
    url: "https://example.invalid/?token=secret-url-value",
    headers: [{ name: "Authorization", value: "secret-unmarked-header", secret: false }],
    queryParams: [{ name: "key", value: "secret-unmarked-query", secret: false }],
    bodyMode: "json",
    bodyTemplate: '{"token":"secret-body-value"}',
    fieldMappings: [],
    triggers: [{ eventType: "fiche.validated", fieldKey: null }],
    auth: { type: "bearer", token: "secret-bearer-value" },
    timeoutMs: 10000,
    maxAttempts: 3,
    retryBackoffMs: 30000,
    followRedirects: false,
    tlsVerify: true,
    allowInsecureHttp: false,
    allowPrivateNetwork: false,
    createdBy: null,
    createdAt: date,
    updatedAt: date,
    deletedAt: null,
  };
  const reads: string[] = [];
  const readers: LinkDependencyReaders = {
    templates: {
      async findAssignedById(tenant, id) {
        reads.push("template");
        expect(tenant).toBe(org);
        expect(id).toBe(template.id);
        return template;
      },
      async findVersionForOrganization(tenant, id, v) {
        reads.push("version");
        expect(tenant).toBe(org);
        expect(id).toBe(template.id);
        expect(v).toBe(version.version);
        return version;
      },
    },
    privacy: {
      async findById(tenant, id) {
        reads.push("privacy");
        expect(tenant).toBe(org);
        return {
          id,
          organizationId: org,
          titre: "Consentement",
          texte: "Texte",
          lien: "",
          actif: true,
          createdBy: null,
          createdAt: date,
          updatedAt: date,
        };
      },
    },
    aiProviders: {
      async findById(tenant, id) {
        reads.push("provider");
        expect(tenant).toBe(org);
        return { id, organizationId: org, preset: "deepseek", archivedAt: null };
      },
    },
    aiModels: {
      async findByModelId(tenant, providerId, modelId) {
        reads.push("model");
        expect(tenant).toBe(org);
        return {
          id: "model-internal",
          organizationId: org,
          providerId,
          modelId,
          label: "Model",
          source: "manual",
          enabled: true,
          lastSeenAt: null,
          createdBy: null,
          createdAt: date,
          updatedAt: date,
        };
      },
    },
    webhooks: {
      async list(tenant, filter) {
        reads.push("webhooks");
        expect(tenant).toBe(org);
        expect(filter).toEqual({ chatLinkId: link.id });
        return [hook];
      },
    },
  };
  return { template, version, page, widget, link, hook, readers, reads };
}
async function refuses(fn: () => Promise<unknown>) {
  let rejected = false;
  try {
    await fn();
  } catch {
    rejected = true;
  }
  expect(rejected).toBe(true);
}
function first<T>(items: T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("Missing fixture");
  return item;
}
function validateProjection(result: Awaited<ReturnType<typeof exportLinkDependencies>>) {
  const bundle = {
    ...example,
    chatbot: { ...result.chatbot, config: example.chatbot.config },
    dependencies: {
      ...example.dependencies,
      templates: result.templates,
      assets: result.assets,
      privacyPolicies: result.privacyPolicies,
      secrets: result.secrets,
    },
    webhooks: result.webhooks,
  };
  expect(parseBundle(JSON.stringify(bundle)).ok).toBe(true);
}
describe("B02.B1 — link dependencies", () => {
  it.each(["page", "widget", "legacy", "approval", "2fa", "profile"] as const)(
    "UI05-A1 refuses a nonportable registered policy (%s) before dependency reads",
    async (kind) => {
      const f = fixture();
      const link = { ...f.link };
      if (kind === "page" || kind === "widget") {
        const channels = channelsForLink(link);
        link.channels = {
          ...channels,
          [kind]: { ...channels[kind], enabled: false, identificationMode: "registered" },
        };
      } else if (kind === "legacy") {
        delete link.channels;
        link.identificationMode = "registered";
      } else if (kind === "approval") link.registrationRequiresApproval = true;
      else if (kind === "2fa") link.registrationTwoFactorRequired = true;
      else link.profileModelId = "profile-internal";
      const unexpected = () => {
        throw new Error("Unexpected dependency read");
      };
      const readers = new Proxy(f.readers, { get: unexpected });
      await expect(exportLinkDependencies(readers, admin, link, options)).rejects.toMatchObject({
        status: 400,
        code: "registered_bundle_v1_unsupported",
      });
      // Same gate when the export requests an archive package.
      await expect(
        exportLinkDependencies(readers, admin, link, { ...options, includeTemplatePackages: true }),
      ).rejects.toMatchObject({ status: 400, code: "registered_bundle_v1_unsupported" });
    },
  );

  it("preserves two channels, exact template, privacy, quota and preference; no internal identifiers", async () => {
    const f = fixture();
    const out = await exportLinkDependencies(f.readers, admin, f.link, options);
    expect(out.templates).toEqual([
      { ref: "template-1", publisherId: "onirtech", key: "starter", version: "1.8.2" },
    ]);
    expect(out.privacyPolicies.length).toBe(1);
    expect(out.chatbot.channels.page.templateRef).toBe(out.chatbot.channels.widget.templateRef);
    expect(out.chatbot.channels.widget.enabled).toBe(false);
    expect(out.chatbot.quotas).toEqual({
      maxFiches: 20,
      maxTokens: null,
      tokenResetMode: "manual",
      tokenResetDays: null,
    });
    expect(out.chatbot.ai).toEqual({
      mode: "preferred",
      preset: "deepseek",
      model: "deepseek-flash",
      required: false,
    });
    expect(JSON.stringify(out).includes("-internal")).toBe(false);
    expect(JSON.stringify(out).includes("secret-unmarked")).toBe(false);
    expect(JSON.stringify(out).includes("secret-url-value")).toBe(false);
    expect(JSON.stringify(out).includes("secret-body-value")).toBe(false);
    expect(JSON.stringify(out).includes("secret-bearer-value")).toBe(false);
    expect(first(out.webhooks).triggers).toEqual([
      { eventType: "fiche.validated", fieldKey: null, fieldKeys: null },
    ]);
    validateProjection(out);
  });
  it("covers all seven auth unions with real parser and no credentials", async () => {
    const auths: WebhookAuth[] = [
      { type: "none" },
      { type: "bearer", token: "credential-test" },
      { type: "basic", username: "credential-test", password: "credential-test" },
      { type: "api_key_header", headerName: "X-Key", key: "credential-test" },
      { type: "api_key_query", paramName: "key", key: "credential-test" },
      { type: "hmac", secret: "credential-test" },
      {
        type: "oauth2_client_credentials",
        tokenUrl: "https://example.invalid/credential-test",
        clientId: "credential-test",
        clientSecret: "credential-test",
        scope: "read",
      },
    ];
    for (const auth of auths) {
      const f = fixture();
      f.hook.auth = auth;
      const out = await exportLinkDependencies(f.readers, admin, f.link, options);
      expect(first(out.webhooks).auth.type).toBe(auth.type);
      expect(JSON.stringify(out).includes("credential-test")).toBe(false);
      validateProjection(out);
    }
  });
  it("preserves the five trigger types and mappings without replaying events", async () => {
    const f = fixture();
    f.hook.triggers = [
      { eventType: "fiche.draft.field_filled", fieldKey: "nom" },
      { eventType: "fiche.draft.fields_filled", fieldKey: null, fieldKeys: ["nom", "email"] },
      { eventType: "fiche.draft.required_fields_filled", fieldKey: null },
      { eventType: "fiche.draft.all_fields_filled", fieldKey: null },
      { eventType: "fiche.validated", fieldKey: null },
    ];
    f.hook.fieldMappings = [
      {
        source: "field",
        field: "nom",
        target: "customer.name",
        required: false,
        fileMode: "signed_url",
      },
    ];
    const out = await exportLinkDependencies(f.readers, admin, f.link, options);
    expect(first(out.webhooks).triggers.length).toBe(5);
    expect(first(out.webhooks).fieldMappings).toEqual(f.hook.fieldMappings);
    validateProjection(out);
  });
  it("rejects a provider returned from a foreign organization", async () => {
    const f = fixture();
    f.readers.aiProviders.findById = async (_tenant, id) => ({
      id,
      organizationId: "foreign",
      preset: "deepseek",
      archivedAt: null,
    });
    await refuses(() => exportLinkDependencies(f.readers, admin, f.link, options));
  });
  it("refuses unauthorized webhook export before any repository read", async () => {
    const f = fixture();
    await refuses(() =>
      exportLinkDependencies(f.readers, { ...admin, role: "marketeur" }, f.link, options),
    );
    expect(f.reads).toEqual([]);
  });
  it("allows explicit omission without webhook or provider reads", async () => {
    const f = fixture();
    const out = await exportLinkDependencies(f.readers, { ...admin, role: "marketeur" }, f.link, {
      includeAiPreference: false,
      includeWebhooks: false,
    });
    expect(out.webhooks).toEqual([]);
    expect(out.secrets).toEqual([]);
    expect(out.omissions.length).toBe(2);
    expect(f.reads).toEqual(["template", "version", "privacy"]);
    validateProjection(out);
  });
  it("refuses a foreign link before reads", async () => {
    const f = fixture();
    f.link.organizationId = "foreign";
    await refuses(() => exportLinkDependencies(f.readers, admin, f.link, options));
    expect(f.reads).toEqual([]);
  });
  it("refuses foreign templates, privacy policies and webhook scopes", async () => {
    const a = fixture();
    a.template.ownerOrganizationId = "foreign";
    await refuses(() => exportLinkDependencies(a.readers, admin, a.link, options));
    const b = fixture();
    const find = b.readers.privacy.findById;
    b.readers.privacy.findById = async (tenant, id) => {
      const policy = await find(tenant, id);
      return policy === null ? null : { ...policy, organizationId: "foreign" };
    };
    await refuses(() => exportLinkDependencies(b.readers, admin, b.link, options));
    const c = fixture();
    c.hook.chatLinkId = "foreign-link";
    await refuses(() => exportLinkDependencies(c.readers, admin, c.link, options));
  });
  it("does not substitute a missing exact version or an unsupported enabled widget", async () => {
    const a = fixture();
    a.readers.templates.findVersionForOrganization = async () => null;
    await refuses(() => exportLinkDependencies(a.readers, admin, a.link, options));
    const b = fixture();
    b.widget.enabled = true;
    await refuses(() => exportLinkDependencies(b.readers, admin, b.link, options));
  });
  it("blocks known local asset URLs in undeclared parameters", async () => {
    const f = fixture();
    f.page.visualTemplateParams.title = "/api/template-param-assets/asset-internal";
    await refuses(() => exportLinkDependencies(f.readers, admin, f.link, options));
  });
  it("does not export a appUser ID", async () => {
    const f = fixture();
    f.link.type = "specifique";
    f.link.appUserId = "app-user-internal";
    const out = await exportLinkDependencies(f.readers, admin, f.link, options);
    expect(out.chatbot.appUserBinding).toBe("required");
    expect(JSON.stringify(out).includes("app-user-internal")).toBe(false);
  });
  it("rejects suspended or unscoped actors", async () => {
    const f = fixture();
    await refuses(() =>
      exportLinkDependencies(f.readers, { ...admin, organizationSuspended: true }, f.link, options),
    );
    await refuses(() =>
      exportLinkDependencies(
        f.readers,
        { ...admin, organizationId: null, isSuperAdmin: true },
        f.link,
        options,
      ),
    );
    expect(f.reads).toEqual([]);
  });
  it("ignores deleted endpoints and preserves multipart empty body", async () => {
    const f = fixture();
    f.hook.deletedAt = date;
    const out = await exportLinkDependencies(f.readers, admin, f.link, options);
    expect(out.webhooks).toEqual([]);
    const g = fixture();
    g.hook.bodyMode = "multipart";
    g.hook.bodyTemplate = "";
    const result = await exportLinkDependencies(g.readers, admin, g.link, options);
    const webhook = first(result.webhooks);
    expect("bodyTemplate" in webhook ? webhook.bodyTemplate : undefined).toBe("");
    validateProjection(result);
  });
});

function bindingFixture() {
  const f = fixture();
  const root: FicheCollecte = {
    id: "root-internal",
    organizationId: org,
    key: "catalogue",
    label: "Catalogue",
    description: "",
    intent: "",
    fields: [
      { name: "nom", label: "Nom", type: "text", required: true },
      { name: "adresse", label: "Adresse", type: "fiche", ficheKey: "adresse", required: false },
    ],
    statuses: [],
    renderTemplate: "{{nom}}",
    instructions: "",
    version: 2,
    createdBy: null,
    createdAt: date,
    updatedAt: date,
  };
  const child: FicheCollecte = {
    ...root,
    id: "child-internal",
    key: "adresse",
    label: "Adresse",
    version: 3,
    fields: [{ name: "ville", label: "Ville", type: "text", required: true }],
    renderTemplate: "{{ville}}",
  };
  f.version.manifest.dataContracts = [
    {
      key: "catalogue",
      label: "Catalogue",
      description: "",
      version: 1,
      loading: "lazy",
      inputs: [],
      schema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                address: {
                  type: "object",
                  properties: { city: { type: "string" } },
                  required: ["city"],
                },
              },
              required: ["name", "address"],
            },
          },
        },
        required: ["items"],
      },
    },
  ];
  const config: ChatbotConfig = {
    id: "config-internal",
    organizationId: org,
    chatLinkId: f.link.id,
    version: 1,
    createdBy: null,
    createdAt: date,
    mission: "inform",
    behaviorMode: "expert",
    collectionMode: "ai",
    systemPrompt: "Présente le catalogue.",
    simple: {
      role: "Assistant",
      objective: "Informer",
      language: { mode: "auto" },
      tone: "",
      guardrails: [],
      extraInstructions: "",
    },
    fiches: [],
    dataSelection: { mode: "all", connaissanceIds: [], mediaIds: [] },
    informationSources: { ...defaultChatbotInformationSources(), dataSources: { models: {} } },
  };
  const global: TemplateFicheBinding = {
    id: "binding-internal",
    revision: 2,
    organizationId: org,
    templateVersionId: f.version.id,
    contractKey: "catalogue",
    linkId: null,
    surface: null,
    mode: "fiche_model",
    modelId: root.id,
    modelVersion: root.version,
    mapping: {
      collection: "items",
      item: {
        name: { kind: "field", field: "nom" },
        address: {
          kind: "object",
          field: "adresse",
          modelId: child.id,
          modelVersion: child.version,
          item: { city: { kind: "field", field: "ville" } },
        },
      },
    },
    conditions: [{ field: "nom", operator: "notEmpty" }],
    maxRows: 50,
  };
  const calls: TemplateFicheBindingScope[] = [];
  const fiches: TemplateFicheBindingRepository = {
    async findPublished(scope) {
      calls.push(scope);
      return scope.linkId === null ? global : null;
    },
    async listPublished() {
      throw new Error("Unexpected list");
    },
    async upsert() {
      throw new Error("Unexpected write");
    },
  };
  const all = [root, child];
  const models: ConfigurationGraphReader = {
    async findById(tenant, id) {
      expect(tenant).toBe(org);
      return all.find((m) => m.id === id) ?? null;
    },
    async findByKey(tenant, key) {
      expect(tenant).toBe(org);
      return all.find((m) => m.key === key) ?? null;
    },
    async findVersion(tenant, id, version) {
      expect(tenant).toBe(org);
      const m = all.find((m) => m.id === id && m.version === version);
      return m ? { ...m, id: "historical-internal", ficheCollecteId: m.id } : null;
    },
  };
  async function run(
    actor: Actor = admin,
    dataExport?: { reader: RecordExportReader; options: RecordExportOptions },
  ) {
    const projection = await exportLinkDependencies(f.readers, actor, f.link, {
      includeAiPreference: false,
      includeWebhooks: false,
    });
    const result = await exportTemplateBindings(
      { templates: f.readers.templates, models, fiches },
      actor,
      f.link,
      config,
      projection,
      dataExport,
    );
    const bundle = {
      ...example,
      chatbot: { ...projection.chatbot, config: result.graph.config },
      dependencies: {
        ...example.dependencies,
        templates: projection.templates,
        privacyPolicies: projection.privacyPolicies,
        assets: [...projection.assets, ...result.assets],
        models: result.graph.models,
        modelVersions: result.graph.modelVersions,
        recordReferences: result.graph.recordReferences,
        secrets: [],
      },
      records: result.records,
      webhooks: [],
      bindings: result.bindings,
    };
    const validation = parseBundle(JSON.stringify(bundle));
    expect(validation.ok).toBe(true);
    return result;
  }
  return { f, root, child, global, fiches, models, config, calls, run };
}

describe("B02.B2 — effective bindings", () => {
  it("exports inherited bindings and models used only by the template, including child versions", async () => {
    const f = bindingFixture();
    const out = await f.run({ ...admin, role: "marketeur" });
    expect(out.graph.models.map((m) => m.ref)).toEqual(["adresse", "catalogue"]);
    expect(out.graph.modelVersions.length).toBe(2);
    expect(out.bindings.length).toBe(2);
    const b = first(out.bindings);
    expect(b.mode).toBe("fiche_model");
    if (b.mode !== "fiche_model" || !("mapping" in b)) throw new Error("Expected mapping");
    expect(JSON.parse(JSON.stringify(b.mapping?.item.address))).toEqual({
      kind: "object",
      field: "adresse",
      modelRef: "adresse",
      modelVersionRef: out.graph.modelVersions.find((v) => v.modelRef === "adresse")?.ref,
      item: { city: { kind: "field", field: "ville" } },
    });
    expect(JSON.stringify(out).includes("-internal")).toBe(false);
    expect(f.calls.map((s) => s.linkId === null)).toEqual([false, true, false, true]);
  });
  it("honors local disabled override and preserves unbound on the other surface", async () => {
    const f = bindingFixture();
    f.fiches.findPublished = async (scope) => {
      f.calls.push(scope);
      return scope.surface === "page"
        ? { ...scope, id: "disabled-internal", revision: 1, mode: "disabled" }
        : null;
    };
    const out = await f.run();
    expect(out.bindings.map((b) => b.mode)).toEqual(["disabled", "unbound"]);
    expect(out.graph.models).toEqual([]);
    expect(f.calls.map((s) => s.surface)).toEqual(["page", "widget", null]);
  });
  it("refuses a foreign inherited binding", async () => {
    const f = bindingFixture();
    f.global.organizationId = "foreign";
    await refuses(f.run);
  });
  it("refuses foreign binding models and stale root versions", async () => {
    const a = bindingFixture();
    a.child.organizationId = "foreign";
    await refuses(a.run);
    const b = bindingFixture();
    b.root.version++;
    await refuses(b.run);
  });
  it("refuses a missing model version instead of synthesizing it", async () => {
    const f = bindingFixture();
    f.models.findVersion = async () => null;
    await refuses(f.run);
  });
});

const assetId = "4c1d7ea7-6acc-42b8-9c1a-9cb0c6729d43";
const imageUrl = `/api/template-param-assets/${assetId}`;
function imageFixture() {
  const f = fixture();
  f.version.manifest.params = [
    {
      key: "gallery",
      label: "Galerie",
      description: "",
      type: "array",
      default: [],
      items: {
        type: "object",
        default: {},
        properties: [{ key: "photo", label: "Photo", description: "", type: "image", default: "" }],
      },
    },
  ];
  f.page.visualTemplateParams = { gallery: [{ photo: imageUrl }] };
  f.widget.visualTemplateParams = f.page.visualTemplateParams;
  const calls: string[] = [];
  f.readers.presentationAssets = {
    async readVerified(tenant, id) {
      calls.push(id);
      expect(tenant).toBe(org);
      return {
        id,
        organizationId: tenant,
        mime: "image/png",
        sizeBytes: 100,
        sha256: "a".repeat(64),
      };
    },
  };
  return { ...f, calls };
}
describe("B02.B2 — portable presentation assets", () => {
  it("requires explicit opt-in before reading a presentation asset", async () => {
    const f = imageFixture();
    await refuses(() => exportLinkDependencies(f.readers, admin, f.link, options));
    expect(f.calls).toEqual([]);
  });
  it("projects only typed nested images, deduplicates between surfaces and validates the resulting bundle", async () => {
    const f = imageFixture();
    const out = await exportLinkDependencies(f.readers, admin, f.link, {
      ...options,
      includeAssets: true,
    });
    expect(f.calls).toEqual([assetId]);
    expect(out.assets).toEqual([
      {
        ref: "asset-param-1",
        kind: "template_param",
        fileName: "asset-param-1.png",
        mime: "image/png",
        sizeBytes: 100,
        sha256: "a".repeat(64),
      },
    ]);
    expect(JSON.parse(JSON.stringify(out.chatbot.channels.page.params))).toEqual({
      gallery: [{ photo: { $asset: "asset-param-1" } }],
    });
    expect(JSON.stringify(out).includes(assetId)).toBe(false);
    validateProjection(out);
    const missing = { ...out, assets: [] };
    let rejected = false;
    try {
      validateProjection(missing);
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });
  it("refuses foreign assets and missing bytes", async () => {
    const f = imageFixture();
    f.readers.presentationAssets = {
      async readVerified(_tenant, id) {
        return {
          id,
          organizationId: "foreign",
          mime: "image/png",
          sizeBytes: 100,
          sha256: "a".repeat(64),
        };
      },
    };
    await refuses(() =>
      exportLinkDependencies(f.readers, admin, f.link, { ...options, includeAssets: true }),
    );
    f.readers.presentationAssets = {
      async readVerified() {
        return null;
      },
    };
    await refuses(() =>
      exportLinkDependencies(f.readers, admin, f.link, { ...options, includeAssets: true }),
    );
  });
  it("refuses a native injected marker and internal URLs in undeclared text", async () => {
    const f = imageFixture();
    f.page.visualTemplateParams = { title: imageUrl };
    await refuses(() =>
      exportLinkDependencies(f.readers, admin, f.link, { ...options, includeAssets: true }),
    );
    f.page.visualTemplateParams = { gallery: [{ photo: { $asset: "injected" } }] };
    await refuses(() =>
      exportLinkDependencies(f.readers, admin, f.link, { ...options, includeAssets: true }),
    );
    expect(f.calls).toEqual([]);
  });
  it("does not fetch external URLs", async () => {
    const f = imageFixture();
    f.page.visualTemplateParams = { gallery: [{ photo: "https://example.invalid/photo.png" }] };
    f.widget.visualTemplateParams = f.page.visualTemplateParams;
    const out = await exportLinkDependencies(f.readers, admin, f.link, {
      ...options,
      includeAssets: true,
    });
    expect(out.assets).toEqual([]);
    expect(f.calls).toEqual([]);
  });
});

describe("B02.C1 — binding and explicit record composition", () => {
  it("composes bindings with an explicitly exported record without exposing internal IDs", async () => {
    const f = bindingFixture();
    const row: Fiche = {
      id: "record-composition-internal",
      organizationId: org,
      conversationId: null,
      appUserId: null,
      createdBy: null,
      definition: {
        key: f.root.key,
        label: f.root.label,
        description: f.root.description,
        systemPrompt: "",
        fields: [first(f.root.fields)],
        statuses: [],
        renderTemplate: f.root.renderTemplate,
      },
      data: { nom: "Fiche composée" },
      archivee: false,
      configId: null,
      ficheKey: f.root.key,
      ficheCollecteId: f.root.id,
      legacyId: null,
      legacyKind: null,
      scopeMode: "global",
      ficheInstanceKey: null,
      conversationFicheInstanceId: null,
      qualificationStatusKey: null,
      qualificationStatusUpdatedAt: null,
      qualificationStatusUpdatedBy: null,
      chatLinkIds: [],
      createdAt: date,
    };
    const out = await f.run(admin, {
      reader: {
        async findEligible() {
          return row;
        },
      },
      options: {
        includeRecords: true,
        selections: [{ modelRef: f.root.key, recordId: row.id }],
      },
    });
    expect(out.records).toHaveLength(1);
    expect(out.bindings.length).toBe(2);
    expect(out.graph.recordSnapshots).toHaveLength(1);
    expect(JSON.stringify(out).includes("-internal")).toBe(false);
  });
});

const reviewed = { acknowledgeSensitiveContent: true, includeWebhooks: false };
const recordId = "8c1d7ea7-6acc-42b8-9c1a-9cb0c6729d43";
function composedFixture() {
  const b = bindingFixture();
  const readers = { ...b.f.readers, models: b.models, fiches: b.fiches };
  return {
    ...b,
    readers,
    export: (input: unknown = reviewed, actor: Actor = admin) =>
      exportChatbot(readers, actor, b.f.link, b.config, input, parseBundle),
  };
}

describe("B02.D1 — final JSON composition", () => {
  it("exports a validated configuration without reading records or omitted dependencies", async () => {
    const f = composedFixture();
    const out = await f.export(reviewed, { ...admin, role: "marketeur" });
    const bundle = JSON.parse(out.text);
    expect(out.recordCount).toBe(0);
    expect(out.assetCount).toBe(0);
    expect(bundle.records).toEqual([]);
    expect(bundle.bindings.length).toBe(2);
    expect(bundle.dependencies.models.length).toBe(2);
    expect(bundle.exportReport.complete).toBe(false);
    expect(bundle.exportReport.options.includeRecords).toBe(false);
    expect(
      bundle.exportReport.omissions.some(
        (d: { code: string }) => d.code === "records_not_requested",
      ),
    ).toBe(true);
    expect(f.f.reads.includes("webhooks")).toBe(false);
    expect(f.f.reads.includes("provider")).toBe(false);
    expect(out.text.includes(org)).toBe(false);
    expect(out.text.includes("-internal")).toBe(false);
    expect(parseBundle(out.text).ok).toBe(true);
  });
  it("rejects invalid options, denied roles, tenant mismatch before any dependency read", async () => {
    const f = composedFixture();
    for (const input of [
      {},
      { ...reviewed, organizationId: org },
      { ...reviewed, includeRecords: "true" },
      { ...reviewed, includeTemplatePackages: true },
      { ...reviewed, includeRecordAssets: true },
      { ...reviewed, selections: [{ modelRef: "catalogue", recordId }] },
      {
        ...reviewed,
        includeRecords: true,
        selections: [{ modelRef: "catalogue", recordId: "invalid" }],
      },
      {
        ...reviewed,
        includeRecords: true,
        selections: [
          { modelRef: "catalogue", recordId },
          { modelRef: "adresse", recordId },
        ],
      },
    ])
      await refuses(() => f.export(input));
    await refuses(() =>
      f.export({ ...reviewed, includeRecords: true }, { ...admin, role: "marketeur" }),
    );
    await refuses(() =>
      f.export({ ...reviewed, includeWebhooks: true }, { ...admin, role: "marketeur" }),
    );
    await refuses(() => f.export(reviewed, { ...admin, role: "lecteur" }));
    await refuses(() => f.export(reviewed, { ...admin, organizationSuspended: true }));
    await refuses(() => f.export(reviewed, { ...admin, organizationId: null, isSuperAdmin: true }));
    f.config.organizationId = "foreign";
    await refuses(() => f.export());
    expect(f.f.reads).toEqual([]);
    expect(f.calls).toEqual([]);
  });
  it("preserves requested webhook and preference with no HTTP secrets", async () => {
    const f = composedFixture();
    f.config.mission = "hybrid";
    f.config.fiches = [
      {
        key: "reservation-demo",
        label: "Réservation",
        description: "",
        intent: "Réserver",
        fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
        renderTemplate: "{{nom}}",
        instructions: "Demander le nom.",
      },
    ];
    const out = await f.export({ ...reviewed, includeWebhooks: true, includeAiPreference: true });
    const bundle = JSON.parse(out.text);
    expect(bundle.webhooks.length).toBe(1);
    expect(bundle.dependencies.secrets.length > 0).toBe(true);
    expect(bundle.chatbot.ai.mode).toBe("preferred");
    expect(out.text.includes("secret-url-value")).toBe(false);
    expect(out.text.includes("secret-bearer-value")).toBe(false);
    expect(out.text.includes("secret-body-value")).toBe(false);
    expect(out.text.includes("secret-unmarked")).toBe(false);
  });
  it("rejects known internal and private-key markers in free text at the final boundary", async () => {
    for (const value of [
      `Consulter /api/chat/source-resource?key=interne`,
      `Document orgs/${org}/private`,
      "-----BEGIN PRIVATE KEY-----\nnot-a-real-key",
      "https://example.invalid/?X-Amz-Credential=secret",
    ]) {
      const f = composedFixture();
      f.config.systemPrompt = value;
      await refuses(() => f.export());
    }
  });
  it("fails closed when final validation rejects the actual serialized document", async () => {
    const f = composedFixture();
    let validated = false;
    await refuses(() =>
      exportChatbot(f.readers, admin, f.f.link, f.config, reviewed, (text) => {
        validated = text.includes('"formatVersion":1');
        return { ok: false, issues: [{ code: "test", path: "/" }] };
      }),
    );
    expect(validated).toBe(true);
  });
  it("normalizes UUID selections and does not require data or asset inclusion by default", () => {
    const defaults = parseExportOptions({ acknowledgeSensitiveContent: true });
    expect(defaults.includeWebhooks).toBe(true);
    expect(defaults.includeRecords).toBe(false);
    expect(defaults.includeAssets).toBe(false);
    expect(defaults.includeRecordAssets).toBe(false);
    expect(defaults.selections).toEqual([]);
    const selected = parseExportOptions({
      ...reviewed,
      includeRecords: true,
      selections: [{ modelRef: "catalogue", recordId: recordId.toUpperCase() }],
    });
    expect(selected.selections).toEqual([{ modelRef: "catalogue", recordId }]);
  });
  it("composes a fiche asset and presentation asset in one final validated document", async () => {
    const f = composedFixture();
    f.f.version.manifest.params = [
      { key: "photo", label: "Photo", description: "", type: "image", default: "" },
    ];
    f.f.page.visualTemplateParams = { photo: imageUrl };
    f.f.widget.visualTemplateParams = { photo: imageUrl };
    const image = { name: "photo", label: "Photo", type: "image" as const, required: true };
    f.root.fields.push(image);
    const key = `orgs/${org}/fiche-resources/${recordId}.png`;
    const row: Fiche = {
      id: recordId,
      organizationId: org,
      conversationId: null,
      appUserId: null,
      createdBy: null,
      definition: {
        key: f.root.key,
        label: f.root.label,
        description: "",
        systemPrompt: "",
        fields: [first(f.root.fields), image],
        statuses: [],
        renderTemplate: "{{nom}}",
      },
      data: { nom: "Fiche", photo: key },
      archivee: false,
      configId: null,
      ficheKey: f.root.key,
      ficheCollecteId: f.root.id,
      legacyId: null,
      legacyKind: null,
      scopeMode: "global",
      ficheInstanceKey: null,
      conversationFicheInstanceId: null,
      qualificationStatusKey: null,
      qualificationStatusUpdatedAt: null,
      qualificationStatusUpdatedBy: null,
      chatLinkIds: [],
      createdAt: date,
    };
    const calls: string[] = [];
    const readers = {
      ...f.readers,
      records: {
        async findEligible() {
          calls.push("record");
          return row;
        },
      },
      presentationAssets: {
        async readVerified(organizationId: string, id: string) {
          calls.push("presentation");
          return { organizationId, id, mime: "image/png", sizeBytes: 100, sha256: "a".repeat(64) };
        },
      },
      recordAssets: {
        async readVerified(organizationId: string, key: string) {
          calls.push("asset");
          return { organizationId, key, mime: "image/png", sizeBytes: 200, sha256: "b".repeat(64) };
        },
      },
    };
    const input = {
      ...reviewed,
      includeRecords: true,
      includeAssets: true,
      includeRecordAssets: true,
      selections: [{ modelRef: f.root.key, recordId }],
    };
    const out = await exportChatbot(readers, admin, f.f.link, f.config, input, parseBundle);
    const bundle = JSON.parse(out.text);
    expect(out.assetCount).toBe(2);
    expect(out.recordCount).toBe(1);
    expect(calls).toEqual(["presentation", "record", "asset"]);
    expect(bundle.dependencies.assets.map((a: { kind: string }) => a.kind)).toEqual([
      "template_param",
      "fiche_resource",
    ]);
    expect(bundle.records[0].data.photo).toEqual({ $asset: "asset-record-1" });
    expect(bundle.chatbot.channels.page.params.photo).toEqual({ $asset: "asset-param-1" });
    expect(bundle.exportReport.options.includeRecordAssets).toBe(true);
    expect(out.text.includes(key)).toBe(false);
    expect(out.text.includes(recordId)).toBe(false);
    expect(out.text.includes(assetId)).toBe(false);
    expect(parseBundle(out.text).ok).toBe(true);
    calls.length = 0;
    await refuses(() =>
      exportChatbot(
        readers,
        admin,
        f.f.link,
        f.config,
        { ...input, includeRecordAssets: false },
        parseBundle,
      ),
    );
    expect(calls.includes("asset")).toBe(false);
    // With 2 Mio of presentation assets and six distinct 10 Mio fiche assets,
    // the seventh fiche read must receive only the remaining 2 Mio budget.
    const mib = 1024 * 1024;
    readers.presentationAssets.readVerified = async (organizationId, id) => ({
      organizationId,
      id,
      mime: "image/png",
      sizeBytes: 2 * mib,
      sha256: "a".repeat(64),
    });
    const ids = Array.from({ length: 7 }, (_, i) => `8c1d7ea7-6acc-42b8-9c1a-9cb0c6729d4${i}`);
    const budgets: number[] = [];
    const manyReaders = {
      ...readers,
      records: {
        async findEligible(_org: string, _link: string, _model: string, id: string) {
          return {
            ...row,
            id,
            data: { ...row.data, photo: `orgs/${org}/fiche-resources/${id}.png` },
          };
        },
      },
      recordAssets: {
        async readVerified(organizationId: string, key: string, maxBytes: number) {
          budgets.push(maxBytes);
          return {
            organizationId,
            key,
            mime: "image/png",
            sizeBytes: 10 * mib,
            sha256: "b".repeat(64),
          };
        },
      },
    };
    await refuses(() =>
      exportChatbot(
        manyReaders,
        admin,
        f.f.link,
        f.config,
        {
          ...input,
          selections: ids.map((id) => ({ modelRef: f.root.key, recordId: id })),
        },
        parseBundle,
      ),
    );
    expect(budgets).toEqual([10, 10, 10, 10, 10, 10, 2].map((n) => n * mib));
  });
});
