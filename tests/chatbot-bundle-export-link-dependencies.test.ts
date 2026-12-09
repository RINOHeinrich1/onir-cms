import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type {
  VisualTemplate,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import {
  exportLinkDependencies,
  type LinkDependencyReaders,
} from "@/application/use-cases/chatbot-bundle/export-link-dependencies";
import {
  type ChatLink,
  DEFAULT_CHAT_LINK_QUOTA,
  emptyChatLinkChannel,
} from "@/domain/entities/chat";
import type { WebhookAuth, WebhookEndpoint } from "@/domain/entities/webhook";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

const org = "org-internal";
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
    visualTemplateParams: { title: "Hôtel" },
  };
  const widget = { ...page, channel: "widget" as const, enabled: false };
  const link: ChatLink = {
    id: "link-internal",
    organizationId: org,
    label: "Hôtel",
    type: "standard",
    surface: "page",
    identificationMode: "anonymous",
    prospectId: null,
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
      privacyPolicies: result.privacyPolicies,
      secrets: result.secrets,
    },
    webhooks: result.webhooks,
  };
  expect(parseBundle(JSON.stringify(bundle)).ok).toBe(true);
}
describe("B02.B1 — link dependencies", () => {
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
  it("blocks known local asset URLs until B02.B2", async () => {
    const f = fixture();
    f.page.visualTemplateParams.title = "/api/template-param-assets/asset-internal";
    await refuses(() => exportLinkDependencies(f.readers, admin, f.link, options));
  });
  it("does not export a prospect ID", async () => {
    const f = fixture();
    f.link.type = "specifique";
    f.link.prospectId = "prospect-internal";
    const out = await exportLinkDependencies(f.readers, admin, f.link, options);
    expect(out.chatbot.prospectBinding).toBe("required");
    expect(JSON.stringify(out).includes("prospect-internal")).toBe(false);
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
