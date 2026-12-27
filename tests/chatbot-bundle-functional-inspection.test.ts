import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { StorageQuotaExceededError } from "@/application/errors";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import type {
  VisualTemplate,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import {
  type AssetInputMode,
  inspectAssets,
} from "@/application/use-cases/chatbot-bundle/inspect-assets";
import { inspectBindings } from "@/application/use-cases/chatbot-bundle/inspect-bindings";
import {
  type FunctionalInspectionReaders,
  inspectFunctionalDependencies,
} from "@/application/use-cases/chatbot-bundle/inspect-functional-dependencies";
import { inspectRecords } from "@/application/use-cases/chatbot-bundle/inspect-records";
import type { StructuralInspectionReaders } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { inspectWebhooksAndQuotas } from "@/application/use-cases/chatbot-bundle/inspect-webhooks-and-quotas";
import {
  type ArchiveInspectionContext,
  composeChatbotImport,
  parsePreviewInput,
} from "@/application/use-cases/chatbot-bundle/preview-import";
import type { AiProviderModel } from "@/domain/entities/ai-model";
import type { AiProvider } from "@/domain/entities/ai-provider";
import type { Confidentialite } from "@/domain/entities/confidentialite";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import { sha256BundleAsset } from "@/infrastructure/chatbot-bundle/hash-asset";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

const providerId = "f49c56ab-0f43-4f77-8980-52fd82f43771";
const actor: Actor = {
  id: "actor-a",
  organizationId: "tenant-a",
  role: "marketeur",
  isSuperAdmin: false,
};
function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("Missing fixture");
  return item;
}
function fixture() {
  const bundle = structuredClone(example);
  const calls: string[] = [];
  const template: VisualTemplate = {
    id: "template-target",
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
    createdAt: "",
    updatedAt: "",
  };
  const version: VisualTemplateVersion = {
    id: "version-target",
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
    createdAt: "2026-12-09T00:00:00Z",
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
      params: [
        { key: "chat_title", label: "Title", description: "", type: "string", default: "Title" },
        { key: "logo", label: "Logo", description: "", type: "image", default: "" },
      ],
      dataContracts: [],
    },
  };
  const installed = [template];
  const structural: StructuralInspectionReaders = {
    parse: parseBundle,
    sha256: (value) => createHash("sha256").update(value).digest("hex"),
    models: {
      async findByKey(org, key) {
        calls.push(`model:${org}:${key}`);
        return null;
      },
      async listVersions(org, id) {
        calls.push(`versions:${org}:${id}`);
        return [];
      },
    },
    templates: {
      async listForOrganization(org) {
        calls.push(`templates:${org}`);
        return installed;
      },
      async findAssignedById(org, id) {
        calls.push(`assigned:${org}:${id}`);
        return installed.find((t) => t.id === id) ?? null;
      },
      async findVersionForOrganization(org, id, v) {
        calls.push(`version:${org}:${id}:${v}`);
        return version.templateId === id && version.version === v ? version : null;
      },
    },
  };
  const policies: Confidentialite[] = [];
  const provider: AiProvider = {
    id: providerId,
    organizationId: "tenant-a",
    label: "DeepSeek",
    preset: "deepseek",
    dialect: "openai",
    baseUrl: "https://secret-provider.invalid",
    apiKeyHint: "secret-hint",
    defaultModel: null,
    archivedAt: null,
    lastTestAt: null,
    lastTestOk: null,
    lastTestError: "",
    createdBy: null,
    createdAt: "",
    updatedAt: "",
  };
  const providers = [provider];
  const model: AiProviderModel = {
    id: "model-native",
    organizationId: "tenant-a",
    providerId,
    modelId: "deepseek-flash",
    label: "Flash",
    source: "manual",
    enabled: true,
    lastSeenAt: null,
    createdBy: null,
    createdAt: "",
    updatedAt: "",
  };
  const readers: FunctionalInspectionReaders = {
    ...structural,
    privacy: {
      async findByTitre(org, titre) {
        calls.push(`privacy:${org}`);
        return policies.find((p) => p.titre.toLowerCase() === titre.toLowerCase()) ?? null;
      },
    },
    aiProviders: {
      async list(org) {
        calls.push(`ai-list:${org}`);
        return providers;
      },
      async findById(org, id) {
        calls.push(`ai-provider:${org}`);
        return providers.find((p) => p.id === id) ?? null;
      },
    },
    aiModels: {
      async findByModelId(org, id, name) {
        calls.push(`ai-model:${org}`);
        return model.providerId === id && model.modelId === name ? model : null;
      },
    },
  };
  const run = (opts: unknown = {}, who = actor) =>
    inspectFunctionalDependencies(readers, who, JSON.stringify(bundle), opts);
  function policy() {
    const p: Confidentialite = {
      ...first(bundle.dependencies.privacyPolicies),
      id: "privacy-target",
      organizationId: "tenant-a",
      createdBy: null,
      createdAt: "",
      updatedAt: "revision-a",
    };
    policies.push(p);
    return p;
  }
  const params = bundle.chatbot.channels.page.params as Record<string, unknown>;
  function asset(key: string) {
    (bundle.dependencies.assets as unknown[]).push({
      ref: "logo-file",
      kind: "template_param",
      fileName: "logo.png",
      mime: "image/png",
      sizeBytes: 100,
      sha256: "a".repeat(64),
    });
    params[key] = { $asset: "logo-file" };
  }
  return {
    bundle,
    calls,
    provider,
    providers,
    model,
    policy,
    version,
    run,
    params,
    asset,
    readers,
    template,
  };
}
async function inspected(f: ReturnType<typeof fixture>, opts: unknown = {}) {
  const r = await f.run(opts);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r;
}
const assign = { aiChoice: { mode: "assign", providerId, model: "deepseek-flash" } };
const inherit = { aiChoice: { mode: "inherit" } };
function code(result: Awaited<ReturnType<typeof inspected>>, value: string) {
  return result.decisions.some((d) => d.code === value);
}

describe("B03.B1 functional dependencies", () => {
  it("plans a policy and validates channels, while an AI preference needs explicit confirmation", async () => {
    const f = fixture();
    const r = await inspected(f);
    expect(r.readyToImport).toBe(false);
    expect(code(r, "privacy_create")).toBe(true);
    expect(r.decisions.filter((d) => d.code === "channel_native_validated").length).toBe(2);
    expect(r.aiTarget).toBe(null);
    expect(r.aiCandidates).toEqual([{ providerId, label: "DeepSeek", model: "deepseek-flash" }]);
    expect(JSON.stringify(r)).not.toContain("secret-provider");
    expect(JSON.stringify(r)).not.toContain("secret-hint");
    expect(f.calls.every((c) => c.includes("tenant-a"))).toBe(true);
  });
  it("reuses a policy only on an explicit choice and full equivalence", async () => {
    const f = fixture();
    const p = f.policy();
    expect(code(await inspected(f), "privacy_reuse_confirmation_required")).toBe(true);
    const yes = await inspected(f, { ...inherit, reusePrivacyRefs: ["privacy-demo"] });
    expect(code(yes, "privacy_compatible")).toBe(true);
    expect(first(yes.privacyTargets).id).toBe("privacy-target");
    p.texte = "different";
    const conflict = await inspected(f, { reusePrivacyRefs: ["privacy-demo"] });
    expect(code(conflict, "privacy_conflict")).toBe(true);
    expect(conflict.privacyTargets).toEqual([]);
  });
  it("rejects a foreign privacy target and unsafe privacy links", async () => {
    const f = fixture();
    f.policy().organizationId = "tenant-b";
    const r = await inspected(f, { reusePrivacyRefs: ["privacy-demo"] });
    expect(code(r, "privacy_unavailable")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("privacy-target");
    first(f.bundle.dependencies.privacyPolicies).lien = "javascript:alert(1)";
    expect(code(await inspected(f), "privacy_invalid")).toBe(true);
  });
  it("requires an explicit destination for a local privacy link", async () => {
    const f = fixture();
    first(f.bundle.dependencies.privacyPolicies).lien = "/confidentialite";
    expect(code(await inspected(f), "privacy_local_link_confirmation_required")).toBe(true);
    expect(
      code(
        await inspected(f, { privacyLinks: { "privacy-demo": "/confidentialite" } }),
        "privacy_create",
      ),
    ).toBe(true);
  });
  it("assigns only an explicitly chosen active model in the active tenant", async () => {
    const f = fixture();
    expect((await inspected(f, assign)).aiTarget).toEqual({
      aiProviderId: providerId,
      aiModel: "deepseek-flash",
    });
    f.model.enabled = false;
    expect(code(await inspected(f, assign), "ai_model_unavailable")).toBe(true);
    f.model.enabled = true;
    f.provider.organizationId = "tenant-b";
    const foreign = await inspected(f, assign);
    expect(code(foreign, "ai_provider_unavailable")).toBe(true);
    expect(foreign.aiTarget).toBe(null);
  });
  it("does not substitute a required AI preference, and optional fallback is explicit", async () => {
    const f = fixture();
    expect((await inspected(f, inherit)).aiTarget).toEqual({ aiProviderId: null, aiModel: null });
    f.bundle.chatbot.ai.required = true;
    expect(code(await inspected(f, inherit), "ai_required_no_substitution")).toBe(true);
    f.provider.preset = "openai";
    expect(code(await inspected(f, assign), "ai_required_no_substitution")).toBe(true);
    f.bundle.chatbot.ai.required = false;
    expect(code(await inspected(f, assign), "ai_alternative_confirmed")).toBe(true);
  });
  it("does not read any AI catalogue when the bundle inherits the target default", async () => {
    const f = fixture();
    Object.assign(f.bundle.chatbot, { ai: { mode: "inherit" } });
    expect(code(await inspected(f), "ai_inherit")).toBe(true);
    expect(f.calls.some((c) => c.startsWith("ai-"))).toBe(false);
  });
  it("uses native validation for parameter types", async () => {
    const f = fixture();
    f.params.chat_title = 42;
    expect(code(await inspected(f), "channel_native_invalid")).toBe(true);
  });
  it("accepts a marker only at a declared image/URL position, and leaves it unresolved", async () => {
    const f = fixture();
    f.asset("logo");
    const r = await inspected(f);
    expect(code(r, "channel_assets_unresolved")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("pending-asset");
    delete f.params.logo;
    f.params.chat_title = { $asset: "logo-file" };
    expect(code(await inspected(f), "channel_dependency_invalid")).toBe(true);
  });
  it("refuses widget privacy and the native widget without a template", async () => {
    const f = fixture();
    Object.assign(f.bundle.chatbot.channels.widget, { privacyRef: "privacy-demo" });
    expect(code(await inspected(f), "widget_privacy_forbidden")).toBe(true);
    Object.assign(f.bundle.chatbot.channels.widget, { privacyRef: null, enabled: true });
    expect(code(await inspected(f), "channel_native_invalid")).toBe(true);
  });
  it("rejects unauthorized actors and invalid options before any read", async () => {
    const f = fixture();
    await expect(f.run({}, { ...actor, role: "lecteur" })).rejects.toThrow();
    await expect(f.run({ privacyLinks: { unknown: "/other" } })).rejects.toThrow();
    await expect(
      f.run({ aiChoice: { mode: "assign", providerId: "foreign", model: "x" } }),
    ).rejects.toThrow();
    expect(f.calls).toEqual([]);
  });
});

describe("B03.B1 — real installed Starter manifest", () => {
  it("validates declared channel parameters against the actual Starter 1.8.2 manifest", async () => {
    const f = fixture();
    const manifest = JSON.parse(
      readFileSync("template-kit/template/onirtech.template.json", "utf8"),
    ) as typeof f.version.manifest;
    f.version.manifest = manifest;
    f.version.version = manifest.version;
    const deps = f.bundle.dependencies.templates[0];
    if (deps === undefined) throw new Error("Missing template dependency");
    deps.version = manifest.version;
    const result = await inspected(f);
    expect(result.readyToImport).toBe(false);
    expect(code(result, "channel_native_validated")).toBe(true);
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

function bindingFixture() {
  const f = fixture();
  const model = first(f.bundle.dependencies.models);
  const {
    key: modelKey,
    label,
    description,
    intent,
    fields,
    statuses,
    renderTemplate,
    instructions,
  } = model.definition;
  const definition = {
    key: modelKey,
    label,
    description,
    intent,
    fields,
    statuses,
    renderTemplate,
    instructions,
  };
  const version = { ref: "chambre-v1", modelRef: model.ref, sourceVersion: 1, definition };
  (f.bundle.dependencies.modelVersions as unknown[]).push(version);
  const key = { surface: "page", templateRef: "starter-ui", contractKey: "catalogue" };
  const binding = {
    ...key,
    mode: "fiche_model",
    modelRef: model.ref,
    modelVersionRef: version.ref,
    mapping: { collection: "items", item: { name: { kind: "field", field: "nom" } } },
    conditions: [{ field: "nom", operator: "notEmpty" }],
  };
  (f.bundle.bindings as unknown[]).push(binding);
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
        required: ["items"],
        properties: {
          items: {
            type: "array",
            items: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
          },
        },
      },
    },
  ];
  const scope: TemplateFicheBindingScope = {
    organizationId: "tenant-a",
    templateVersionId: f.version.id,
    contractKey: "catalogue",
    linkId: null,
    surface: null,
  };
  const global: TemplateFicheBinding = {
    ...scope,
    id: "global-internal",
    revision: 7,
    mode: "fiche_model",
    modelId: "global-model-internal",
    modelVersion: 1,
    mapping: {
      collection: "items",
      item: { name: { kind: "constant", value: "private-global-value" } },
    },
    maxRows: 100,
  };
  let targetDefault: TemplateFicheBinding | null = null;
  const reads: TemplateFicheBindingScope[] = [];
  const current: FicheCollecte = {
    ...(model.definition as FicheCollecte),
    id: "model-internal",
    organizationId: "tenant-a",
    version: 7,
    scopeMode: "global",
    createdBy: null,
    createdAt: "",
    updatedAt: "revision-7",
  };
  const history: FicheCollecteVersion = {
    ...current,
    id: "history-internal",
    ficheCollecteId: current.id,
  };
  function reuse() {
    f.readers.models.findByKey = async (_org, key) => (key === current.key ? current : null);
    f.readers.models.listVersions = async (_org, id) => (id === current.id ? [history] : []);
  }
  async function run(who: Actor = { ...actor, role: "admin" }, opts: unknown = inherit) {
    const r = await inspectBindings(
      {
        ...f.readers,
        bindings: {
          async findPublished(s) {
            reads.push(s);
            return targetDefault;
          },
        },
      },
      who,
      JSON.stringify(f.bundle),
      opts,
    );
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    return r;
  }
  function unbound() {
    (f.bundle.bindings as unknown[]).splice(0, 1, { ...key, mode: "unbound" });
  }
  function disabled() {
    (f.bundle.bindings as unknown[]).splice(0, 1, { ...key, mode: "disabled" });
  }
  return {
    ...f,
    binding,
    current,
    history,
    versionDefinition: version.definition,
    reads,
    global,
    reuse,
    run,
    unbound,
    disabled,
    setGlobal: (value: TemplateFicheBinding | null) => {
      targetDefault = value;
    },
  };
}

describe("B03.B2 binding inspection", () => {
  it("compiles a binding for a planned model without leaking synthetic IDs", async () => {
    const f = bindingFixture();
    const r = await f.run();
    expect(r.readyToImport).toBe(false);
    expect(first(r.decisions).code).toBe("binding_compiled");
    expect(first(r.overrides).mode).toBe("fiche_model");
    expect(JSON.stringify(r.overrides)).not.toContain("bundle-preview:");
    expect(f.reads).toHaveLength(0);
  });
  it("compiles a nested portable mapping using both planned current models", async () => {
    const f = bindingFixture();
    // Current definition and version fixture share the fields array.
    (first(f.bundle.dependencies.models).definition.fields as unknown[]).push({
      name: "details",
      label: "Details",
      type: "fiche",
      required: false,
      ficheKey: "reservation-demo",
    });
    Object.assign(f.binding.mapping.item, {
      details: {
        kind: "object",
        field: "details",
        modelRef: "reservation-demo",
        modelVersionRef: "reservation-demo-v1",
        item: { guest: { kind: "field", field: "nom" } },
      },
    });
    const properties = first(f.version.manifest.dataContracts ?? []).schema.properties;
    const item = properties?.items?.items;
    if (!item?.properties) throw new Error("Missing contract fixture");
    item.properties.details = {
      type: "object",
      required: ["guest"],
      properties: { guest: { type: "string" } },
    };
    const r = await f.run();
    expect(first(r.decisions).code).toBe("binding_compiled");
    expect(JSON.stringify(r.overrides)).not.toContain("bundle-preview:");
  });
  it("rejects a mapping incompatible with the exact target contract", async () => {
    const f = bindingFixture();
    f.binding.mapping.item.name.field = "prix";
    const r = await f.run();
    expect(first(r.decisions).code).toBe("binding_compile_failed");
    expect(r.overrides).toHaveLength(0);
  });
  it("rejects a declared contract absent from the target manifest", async () => {
    const f = bindingFixture();
    f.version.manifest.dataContracts = [];
    expect(first((await f.run()).decisions).code).toBe("binding_contract_unresolved");
  });
  it("does not inherit a target global binding for an unbound source", async () => {
    const f = bindingFixture();
    f.unbound();
    f.setGlobal(f.global);
    const r = await f.run();
    expect(first(r.decisions).code).toBe("binding_mask_target_default");
    expect(first(r.overrides).mode).toBe("disabled");
    expect(f.reads).toEqual([
      {
        organizationId: "tenant-a",
        templateVersionId: f.version.id,
        contractKey: "catalogue",
        linkId: null,
        surface: null,
      },
    ]);
    expect(JSON.stringify(r)).not.toContain("private-global-value");
  });
  it("blocks masking a global binding without the native write permission", async () => {
    const f = bindingFixture();
    f.unbound();
    f.setGlobal(f.global);
    const r = await f.run(actor);
    expect(first(r.decisions).code).toBe("binding_write_forbidden");
    expect(r.overrides).toHaveLength(0);
  });
  it("preserves an explicit disabled binding without consulting target defaults", async () => {
    const f = bindingFixture();
    f.disabled();
    const r = await f.run();
    expect(first(r.decisions).code).toBe("binding_disabled");
    expect(f.reads).toHaveLength(0);
  });
  it("leaves an omitted contract unbound only if no target default exists", async () => {
    const f = bindingFixture();
    f.bundle.bindings.length = 0;
    const r = await f.run();
    expect(first(r.decisions).code).toBe("binding_omitted_unbound");
    expect(r.overrides).toHaveLength(0);
  });
  it("requires review of target data exposure when reusing a current model", async () => {
    const f = bindingFixture();
    f.reuse();
    const r = await f.run(
      { ...actor, role: "admin" },
      { ...inherit, reuseModelRefs: ["chambre-demo"] },
    );
    expect(first(r.decisions).code).toBe("binding_compiled");
    expect(r.exposureReviewRequired).toEqual(["chambre-demo"]);
  });
  it("marks a binding waiting for explicit model reuse as a choice", async () => {
    const f = bindingFixture();
    f.reuse();
    const r = await f.run();
    expect(first(r.decisions)).toMatchObject({
      code: "binding_model_unresolved",
      action: "choice_required",
    });
    expect(r.overrides).toHaveLength(0);
  });
  it("blocks a historical version even when its content is identical to current", async () => {
    const f = bindingFixture();
    f.reuse();
    f.history.version = 6;
    const r = await f.run(
      { ...actor, role: "admin" },
      { ...inherit, reuseModelRefs: ["chambre-demo"] },
    );
    expect(first(r.decisions).code).toBe("binding_model_unresolved");
  });
  it("rejects a foreign global binding before any local override can be planned", async () => {
    const f = bindingFixture();
    f.unbound();
    f.setGlobal({ ...f.global, organizationId: "tenant-b" });
    await expect(f.run()).rejects.toThrow();
  });
});

describe("B03.B2 — real installed manifest with dataContracts", () => {
  it("walks real Immersive contracts without resolving or writing bindings", async () => {
    const f = bindingFixture();
    const rawManifest = JSON.parse(
      readFileSync("template-kit/template-immersive/onirtech.template.json", "utf8"),
    );
    const parsedManifest = validateTemplateManifest(rawManifest);
    if (!parsedManifest.ok) throw new Error(JSON.stringify(parsedManifest.errors));
    const manifest = parsedManifest.value;
    f.version.manifest = manifest;
    f.version.version = manifest.version;
    f.template.key = manifest.id;
    const dep = f.bundle.dependencies.templates[0];
    if (dep === undefined) throw new Error("Missing template dependency");
    dep.key = manifest.id;
    dep.version = manifest.version;
    f.bundle.bindings.length = 0;
    const result = await f.run();
    expect(result.readyToImport).toBe(false);
    expect(result.decisions.map((d) => d.code)).toEqual([
      "binding_omitted_unbound",
      "binding_omitted_unbound",
    ]);
    expect(JSON.stringify(result)).not.toContain("bundle-preview:");
  });
});

const targetRecordId = "c4186ee1-b6c6-4917-9dea-5e4952507ddd";
function recordFixture() {
  const f = bindingFixture();
  f.bundle.bindings.length = 0;
  f.version.manifest.dataContracts = [];
  const reads: string[][] = [];
  let foreign = false;
  const run = async (
    dataOptions: unknown = {},
    bindingOptions: unknown = inherit,
    who: Actor = actor,
  ) => {
    const result = await inspectRecords(
      {
        ...f.readers,
        bindings: {
          async findPublished() {
            return null;
          },
        },
        recordTargets: {
          async findReusable(org, modelId, id) {
            reads.push([org, modelId, id]);
            return { id, organizationId: foreign ? "tenant-b" : org, modelId };
          },
        },
      },
      who,
      JSON.stringify(f.bundle),
      bindingOptions,
      dataOptions,
    );
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    return result;
  };
  function externalize() {
    const record = first(f.bundle.records);
    f.bundle.records.shift();
    (f.bundle.dependencies.recordReferences as unknown[]).push({
      ref: record.ref,
      modelRef: record.modelRef,
    });
  }
  return {
    ...f,
    run,
    reads,
    externalize,
    setForeign: () => {
      foreign = true;
    },
  };
}
describe("B03.C1 record inspection", () => {
  it("does not include delivered data by default or silently remove selections", async () => {
    const f = recordFixture();
    const r = await f.run();
    expect(r.records).toHaveLength(0);
    expect(r.readyToImport).toBe(false);
    expect(r.decisions.filter((d) => d.code === "record_import_or_omission_required")).toHaveLength(
      2,
    );
    expect(first(r.selections).recordRefs).toEqual(["chambre-standard", "chambre-suite"]);
    expect(f.reads).toHaveLength(0);
  });
  it("plans two distinct confined records after explicit opt-in", async () => {
    const f = recordFixture();
    const r = await f.run({ includeRecords: true });
    expect(r.records).toHaveLength(2);
    expect(first(r.records).scope).toEqual({ mode: "restricted", links: ["self"] });
    expect(r.modelScopes).toHaveLength(2);
    expect(f.reads).toHaveLength(0);
  });
  it("keeps selected empty after explicit omission", async () => {
    const f = recordFixture();
    const r = await f.run({ omitRecordRefs: ["chambre-standard", "chambre-suite"] });
    expect(first(r.selections)).toEqual({
      modelRef: "chambre-demo",
      mode: "selected",
      recordRefs: [],
    });
    expect(r.records).toHaveLength(0);
  });
  it("blocks an inaccessible selected record even when import is requested", async () => {
    const f = recordFixture();
    first(f.bundle.records).scope.mode = "none";
    first(f.bundle.records).scope.links.length = 0;
    const r = await f.run({ includeRecords: true });
    expect(r.decisions.some((d) => d.code === "record_selection_inaccessible")).toBe(true);
  });
  it("evaluates inherit against model scope, not default scope", async () => {
    const f = recordFixture();
    first(f.bundle.records).scope.mode = "inherit";
    first(f.bundle.records).scope.links.length = 0;
    first(f.bundle.dependencies.models).defaultScope.mode = "none";
    first(f.bundle.dependencies.models).defaultScope.links.length = 0;
    const r = await f.run({ includeRecords: true });
    expect(first(r.records).scope).toEqual({ mode: "restricted", links: ["self"] });
    expect(first(r.modelScopes).defaultScope).toEqual({ mode: "none" });
  });
  it("does not look up an external reference without an explicit mapping", async () => {
    const f = recordFixture();
    f.externalize();
    const r = await f.run({ includeRecords: true });
    expect(r.decisions.some((d) => d.code === "record_mapping_required")).toBe(true);
    expect(f.reads).toHaveLength(0);
  });
  it("requires explicit review before exposing local records on a reused model", async () => {
    const f = recordFixture();
    f.reuse();
    f.externalize();
    const r = await f.run(
      { recordMappings: [{ ref: "chambre-standard", recordId: targetRecordId }] },
      { ...inherit, reuseModelRefs: ["chambre-demo"] },
    );
    expect(r.decisions.some((d) => d.code === "target_exposure_review_required")).toBe(true);
    expect(f.reads).toHaveLength(0);
  });
  it("resolves an explicitly chosen target with tenant and model checks", async () => {
    const f = recordFixture();
    f.reuse();
    f.externalize();
    const r = await f.run(
      {
        recordMappings: [{ ref: "chambre-standard", recordId: targetRecordId }],
        approveExposureRefs: ["chambre-demo"],
      },
      { ...inherit, reuseModelRefs: ["chambre-demo"] },
    );
    expect(r.recordTargets).toEqual([
      { ref: "chambre-standard", modelRef: "chambre-demo", id: targetRecordId },
    ]);
    expect(f.reads).toEqual([["tenant-a", f.current.id, targetRecordId]]);
    f.setForeign();
    const denied = await f.run(
      {
        recordMappings: [{ ref: "chambre-standard", recordId: targetRecordId }],
        approveExposureRefs: ["chambre-demo"],
      },
      { ...inherit, reuseModelRefs: ["chambre-demo"] },
    );
    expect(denied.recordTargets).toHaveLength(0);
    expect(denied.decisions.some((d) => d.code === "record_target_unavailable")).toBe(true);
  });
  it("keeps mode all dynamic without enumerating local records", async () => {
    const f = recordFixture();
    f.reuse();
    const source = f.bundle.chatbot.config.informationSources.dataSources.models["chambre-demo"];
    source.mode = "all";
    source.recordRefs = [];
    const r = await f.run({}, { ...inherit, reuseModelRefs: ["chambre-demo"] });
    expect(first(r.selections)).toEqual({ modelRef: "chambre-demo", mode: "all", recordRefs: [] });
    expect(r.records).toHaveLength(0);
    expect(r.decisions.some((d) => d.code === "target_exposure_review_required")).toBe(true);
    expect(f.reads).toHaveLength(0);
  });
  it("requires an additional opt-in for archived unselected records", async () => {
    const f = recordFixture();
    const source = f.bundle.chatbot.config.informationSources.dataSources.models["chambre-demo"];
    source.recordRefs = ["chambre-suite"];
    first(f.bundle.records).archivee = true;
    const r = await f.run({ includeRecords: true });
    expect(r.records).toHaveLength(1);
    expect(r.decisions.some((d) => d.code === "record_archive_confirmation_required")).toBe(true);
    const included = await f.run({ includeRecords: true, includeArchivedRecords: true });
    expect(first(included.records).archivee).toBe(true);
  });
  it("rejects unknown and conflicting choices before reading dependencies", async () => {
    const f = recordFixture();
    await expect(f.run({ omitRecordRefs: ["unknown"] })).rejects.toThrow();
    await expect(f.run({ includeRecords: true, extra: true })).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
    expect(f.reads).toHaveLength(0);
  });
  it("requires permission before reading dependencies", async () => {
    const f = recordFixture();
    await expect(
      f.run({ includeRecords: true }, inherit, { ...actor, role: "lecteur" }),
    ).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
  });
});

describe("B03.C2 physical resources", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  function assetFixture() {
    const f = recordFixture();
    f.asset("logo");
    const asset = first(
      f.bundle.dependencies.assets as unknown as {
        sizeBytes: number;
        sha256: string;
        mime: string;
      }[],
    );
    asset.sizeBytes = png.byteLength;
    asset.sha256 = sha256BundleAsset(png);
    const run = async (
      supplied: ReadonlyMap<string, Uint8Array> = new Map(),
      dataOptions: unknown = {},
      inputMode: AssetInputMode = "explicit",
    ) => {
      const result = await inspectAssets(
        {
          ...f.readers,
          bindings: {
            async findPublished() {
              return null;
            },
          },
          recordTargets: {
            async findReusable() {
              throw new Error("Unexpected record lookup");
            },
          },
          sha256Bytes: sha256BundleAsset,
        },
        actor,
        JSON.stringify(f.bundle),
        inherit,
        dataOptions,
        supplied,
        inputMode,
      );
      if (!result.ok) throw new Error(JSON.stringify(result.issues));
      return result;
    };
    return { ...f, assetMetadata: asset, run };
  }
  it("requires actual bytes even with a valid declared digest", async () => {
    const f = assetFixture();
    const r = await f.run();
    expect(r.decisions[0]?.code).toBe("asset_bytes_required");
    expect(r.verifiedBytes).toBe(0);
    expect(r.readyToImport).toBe(false);
  });
  it("checks size, hash and native MIME; returns no bytes or fabricated URLs", async () => {
    const f = assetFixture();
    const r = await f.run(new Map([["logo-file", png]]));
    expect(r.decisions[0]?.code).toBe("asset_bytes_verified");
    expect(r.verifiedBytes).toBe(png.byteLength);
    expect(r.channelsWithVerifiedAssets).toEqual(["page"]);
    expect(r.readyToImport).toBe(false);
    expect(JSON.stringify(r)).not.toContain("pending-asset");
    expect((await f.run(new Map([["logo-file", png.slice(0, 1)]]))).decisions[0]?.code).toBe(
      "asset_size_mismatch",
    );
    expect(
      (await f.run(new Map([["logo-file", new Uint8Array(png.length)]]))).decisions[0]?.code,
    ).toBe("asset_digest_mismatch");
    f.assetMetadata.mime = "image/jpeg";
    expect((await f.run(new Map([["logo-file", png]]))).decisions[0]?.code).toBe(
      "asset_mime_mismatch",
    );
  });
  it("does not process undeclared or untyped submissions", async () => {
    const f = assetFixture();
    await expect(f.run(new Map([["unknown", png]]))).rejects.toThrow();
    delete f.params.logo;
    f.params.chat_title = { $asset: "logo-file" };
    const r = await f.run();
    expect(
      r.records.bindings.functional.decisions.some((d) => d.code === "channel_dependency_invalid"),
    ).toBe(true);
    expect(r.verifiedBytes).toBe(0);
    await expect(f.run(new Map([["logo-file", png]]))).rejects.toThrow();
  });
  it("requires record opt-in, deduplicates a shared asset and respects explicit omission", async () => {
    const f = assetFixture();
    (first(f.bundle.dependencies.models).definition.fields as unknown[]).push({
      name: "photo",
      label: "Photo",
      type: "file",
      required: false,
      file: { accept: ["image/png"], maxFiles: 1, maxBytes: 1024 },
    });
    (f.bundle.dependencies.assets as unknown[]).push({
      ref: "record-photo",
      kind: "fiche_resource",
      fileName: "photo.png",
      mime: "image/png",
      sizeBytes: png.byteLength,
      sha256: sha256BundleAsset(png),
    });
    for (const record of f.bundle.records)
      (record.data as Record<string, unknown>).photo = { $asset: "record-photo" };
    const supplied = new Map([["record-photo", png]]);
    await expect(f.run(supplied)).rejects.toThrow();
    const archive = new Map([
      ["record-photo", png],
      ["logo-file", png],
    ]);
    const withoutData = await f.run(archive, {}, "verified_archive");
    expect(withoutData.verifiedAssets.map((asset) => asset.ref)).toEqual(["logo-file"]);
    expect(withoutData.decisions.find((d) => d.ref === "record-photo")?.action).toBe("omit");
    const withData = await f.run(archive, { includeRecords: true }, "verified_archive");
    expect(withData.verifiedAssets.map((asset) => asset.ref)).toEqual([
      "logo-file",
      "record-photo",
    ]);
    await expect(f.run(supplied, {}, "verified_archive")).rejects.toThrow();
    await expect(
      f.run(new Map([...archive, ["unknown", png]]), {}, "verified_archive"),
    ).rejects.toThrow();
    const result = await f.run(supplied, { includeRecords: true });
    expect(result.verifiedAssets.map((a) => a.ref)).toEqual(["record-photo"]);
    expect(result.verifiedBytes).toBe(png.byteLength);
    expect(result.decisions.find((d) => d.ref === "record-photo")?.paths).toHaveLength(2);
    await expect(
      f.run(supplied, {
        includeRecords: true,
        omitRecordRefs: ["chambre-standard", "chambre-suite"],
      }),
    ).rejects.toThrow();
  });
  it("finds shared resources inside typed sub-fiches and arrays of sub-fiches", async () => {
    const f = assetFixture();
    const child = f.bundle.dependencies.models.find((model) => model.ref === "reservation-demo");
    if (child === undefined) throw new Error("Missing child model");
    (child.definition.fields as unknown[]).push({
      name: "photo",
      label: "Photo",
      type: "image",
      required: false,
    });
    (first(f.bundle.dependencies.models).definition.fields as unknown[]).push(
      {
        name: "details",
        label: "Details",
        type: "fiche",
        ficheKey: "reservation-demo",
        required: false,
      },
      {
        name: "entries",
        label: "Entries",
        type: "tableau_de_fiches",
        ficheKey: "reservation-demo",
        required: false,
      },
    );
    (f.bundle.dependencies.assets as unknown[]).push({
      ref: "nested-photo",
      kind: "fiche_resource",
      fileName: "photo.png",
      mime: "image/png",
      sizeBytes: png.byteLength,
      sha256: sha256BundleAsset(png),
    });
    const childData = {
      nom: "Demo",
      email: "demo@example.invalid",
      arrivee: "2026-12-01",
      depart: "2026-12-02",
      chambre: "Demo",
      photo: { $asset: "nested-photo" },
    };
    Object.assign(first(f.bundle.records).data, { details: childData, entries: [childData] });
    const r = await f.run(new Map([["nested-photo", png]]), { includeRecords: true });
    expect(r.verifiedAssets.map((asset) => asset.ref)).toEqual(["nested-photo"]);
    expect(r.decisions.find((d) => d.ref === "nested-photo")?.paths).toEqual([
      "/records/0/data/details/photo",
      "/records/0/data/entries/0/photo",
    ]);
    expect(r.verifiedBytes).toBe(png.byteLength);
  });
  it("counts cumulative declared presentation bytes without allocating buffers", async () => {
    const f = assetFixture();
    for (let i = 0; i < 17; i += 1) {
      const key = `photo_${i}`;
      f.version.manifest.params.push({
        key,
        label: key,
        description: "",
        type: "image",
        default: "",
      });
      f.params[key] = { $asset: key };
      (f.bundle.dependencies.assets as unknown[]).push({
        ref: key,
        kind: "template_param",
        fileName: `${key}.png`,
        mime: "image/png",
        sizeBytes: 2 * 1024 * 1024,
        sha256: "c".repeat(64),
      });
    }
    const r = await f.run();
    expect(r.decisions.some((d) => d.code === "asset_budget_exceeded")).toBe(true);
    expect(r.verifiedBytes).toBe(0);
  });
  it("does not require package bytes when the exact template is already resolved", async () => {
    const f = assetFixture();
    Object.assign(first(f.bundle.dependencies.templates), { packageAssetRef: "package-file" });
    (f.bundle.dependencies.assets as unknown[]).push({
      ref: "package-file",
      kind: "template_package",
      fileName: "starter.zip",
      mime: "application/zip",
      sizeBytes: 100,
      sha256: "b".repeat(64),
    });
    const r = await f.run();
    expect(r.decisions.find((d) => d.ref === "package-file")?.code).toBe(
      "package_transport_not_required",
    );
    expect(r.readyToImport).toBe(false);
  });
});

describe("B03.C3 webhooks, secret slots and quotas", () => {
  function automationFixture() {
    const f = recordFixture();
    const quotaCalls: unknown[][] = [];
    let capacity = { maxChatbots: 2 as number | null, chatbotsCount: 1 };
    let storageDenied = false;
    const run = async (options: unknown = {}, who: Actor = { ...actor, role: "admin" }) => {
      const result = await inspectWebhooksAndQuotas(
        {
          ...f.readers,
          bindings: {
            async findPublished() {
              return null;
            },
          },
          recordTargets: {
            async findReusable() {
              throw new Error("Unexpected record lookup");
            },
          },
          sha256Bytes: sha256BundleAsset,
          chatbotCapacity: {
            async read(org) {
              quotaCalls.push([org]);
              return capacity;
            },
          },
          storageQuota: {
            async assertCanStore(org, bytes) {
              quotaCalls.push([org, bytes]);
              if (storageDenied) throw new StorageQuotaExceededError("private quota details");
            },
          },
        },
        who,
        JSON.stringify(f.bundle),
        inherit,
        {},
        new Map(),
        options,
      );
      if (!result.ok) throw new Error(JSON.stringify(result.issues));
      return result;
    };
    return {
      ...f,
      run,
      quotaCalls,
      setFull: () => {
        capacity = { maxChatbots: 1, chatbotsCount: 1 };
      },
      denyStorage: () => {
        storageDenied = true;
      },
    };
  }
  it("requires webhook creation permission without silently omitting it", async () => {
    const f = automationFixture();
    const r = await f.run({}, actor);
    expect(r.decisions.some((d) => d.code === "webhook_permission_denied")).toBe(true);
    expect(r.secretSlots).toEqual([]);
    expect(r.readyToImport).toBe(false);
  });
  it("requires explicit literal review and returns only slot refs and paths", async () => {
    const f = automationFixture();
    const r = await f.run();
    expect(r.decisions.some((d) => d.code === "webhook_review_required")).toBe(true);
    expect(r.secretSlots).toEqual([
      {
        ref: "reservation-token",
        uses: [{ webhookRef: "reservation-validation", path: "/webhooks/0/auth/tokenRef" }],
      },
    ]);
    expect(r.decisions.some((d) => d.code === "webhook_secret_values_required")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("bundle-validation-placeholder");
    expect(JSON.stringify(r)).not.toContain("example.invalid/reservations");
    const reviewed = await f.run({ reviewWebhookRefs: ["reservation-validation"] });
    expect(reviewed.decisions.some((d) => d.code === "webhook_review_required")).toBe(false);
    expect(reviewed.decisions.some((d) => d.code === "webhook_secret_values_required")).toBe(true);
  });
  it("omits only an explicitly named endpoint and drops its slot requirements", async () => {
    const f = automationFixture();
    const r = await f.run({ omitWebhookRefs: ["reservation-validation"] }, actor);
    expect(r.decisions.some((d) => d.code === "webhook_explicitly_omitted")).toBe(true);
    expect(r.secretSlots).toHaveLength(0);
    await expect(f.run({ omitWebhookRefs: ["unknown"] })).rejects.toThrow();
    await expect(f.run({ secrets: { token: "not-accepted" } })).rejects.toThrow();
    await expect(
      f.run({
        omitWebhookRefs: ["reservation-validation"],
        reviewWebhookRefs: ["reservation-validation"],
      }),
    ).rejects.toThrow();
  });
  it("does not accept unsafe network preferences or credential-bearing literal URLs", async () => {
    const f = automationFixture();
    const hook = first(f.bundle.webhooks);
    const options = { reviewWebhookRefs: [hook.ref] };
    hook.allowPrivateNetwork = true;
    expect(
      (await f.run(options)).decisions.some(
        (d) => d.code === "webhook_network_policy_requires_resolution",
      ),
    ).toBe(true);
    hook.allowPrivateNetwork = false;
    hook.url = "https://example.invalid/reservations?api_key=fake-test-value";
    const r = await f.run(options);
    expect(r.decisions.some((d) => d.code === "webhook_sensitive_literal_requires_slot")).toBe(
      true,
    );
    expect(JSON.stringify(r)).not.toContain("fake-test-value");
  });
  it("checks tenant capacity and declared asset bytes even before upload", async () => {
    const f = automationFixture();
    f.asset("logo");
    f.setFull();
    f.denyStorage();
    const r = await f.run();
    expect(f.quotaCalls).toEqual([["tenant-a"], ["tenant-a", 100]]);
    expect(r.plannedAssetBytes).toBe(100);
    expect(r.assets.verifiedBytes).toBe(0);
    expect(r.decisions.some((d) => d.code === "organization_chatbot_limit_reached")).toBe(true);
    expect(r.decisions.some((d) => d.code === "organization_storage_quota_exceeded")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("private quota details");
  });
});

describe("B03.D composed preview", () => {
  function previewFixture() {
    const f = recordFixture();
    const run = (
      dataOptions: unknown = {},
      webhookOptions: unknown = {},
      who: Actor = { ...actor, role: "admin" },
      bindingOptions: unknown = inherit,
      archive?: ArchiveInspectionContext,
    ) =>
      composeChatbotImport(
        {
          ...f.readers,
          bindings: {
            async findPublished() {
              return null;
            },
          },
          recordTargets: {
            async findReusable() {
              throw new Error("Unexpected record lookup");
            },
          },
          sha256Bytes: sha256BundleAsset,
          chatbotCapacity: {
            async read() {
              return { maxChatbots: null, chatbotsCount: 0 };
            },
          },
          storageQuota: { async assertCanStore() {} },
        },
        who,
        parsePreviewInput({
          bundle: JSON.stringify(f.bundle),
          bindingOptions,
          dataOptions,
          webhookOptions,
        }),
        Date.now(),
        archive,
      ).then((result) => result.preview);
    return { ...f, run };
  }

  it.each([
    ["page", true],
    ["page", false],
    ["widget", false],
  ] as const)(
    "UI05-A1 blocks registered V1 %s (enabled=%s) in JSON and archive previews",
    async (surface, enabled) => {
      const f = previewFixture();
      const channel = f.bundle.chatbot.channels[surface];
      channel.identificationMode = "registered";
      channel.enabled = enabled;
      const expected = {
        ok: false,
        readyToImport: false,
        status: "invalid",
        issues: [
          {
            code: "registered_bundle_v1_unsupported",
            path: `/chatbot/channels/${surface}/identificationMode`,
          },
        ],
      };
      expect(parseBundle(JSON.stringify(f.bundle)).ok).toBe(true);
      expect(await f.run()).toEqual(expected);
      expect(
        await f.run({}, {}, { ...actor, role: "admin" }, inherit, {
          digest: "a".repeat(64),
          supplied: new Map(),
        }),
      ).toEqual(expected);
    },
  );
  it("binds an internal archive digest without authorizing physical import", async () => {
    const f = previewFixture();
    const data = { omitRecordRefs: ["chambre-standard", "chambre-suite"] };
    const hooks = { omitWebhookRefs: ["reservation-validation"] };
    const who: Actor = { ...actor, role: "admin" };
    const json = await f.run(data, hooks, who);
    if (!json.ok) throw new Error("Invalid fixture");
    f.asset("logo");
    const archive = {
      digest: "a".repeat(64),
      supplied: new Map<string, Uint8Array>([["logo-file", new Uint8Array(100)]]),
    };
    const first = await f.run(data, hooks, who, inherit, archive);
    const second = await f.run(data, hooks, who, inherit, { ...archive, digest: "b".repeat(64) });
    if (!json.ok || !first.ok || !second.ok) throw new Error("Invalid fixture");
    expect(json.status).toBe("ready");
    expect(first.status).toBe("blocked");
    expect(first.planHash).not.toBe(json.planHash);
    expect(second.planHash).not.toBe(first.planHash);
  });
  it("does not promote an unresolved choice to readiness and omits native payloads", async () => {
    const f = previewFixture();
    const r = await f.run();
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.readyToImport).toBe(false);
    expect(r.decisions.some((d) => d.code === "record_import_or_omission_required")).toBe(true);
    expect(r.decisions.some((d) => d.code === "webhook_review_required")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("example.invalid/reservations");
    expect(JSON.stringify(r)).not.toContain("template-target");
    expect(JSON.stringify(r)).not.toContain("privacyTargets");
    expect(JSON.stringify(r)).not.toContain("bundle-validation-placeholder");
  });
  it("preserves selected empty, requires secret values, and hashes choices", async () => {
    const f = previewFixture();
    const data = { omitRecordRefs: ["chambre-standard", "chambre-suite"] };
    const reviewed = { reviewWebhookRefs: ["reservation-validation"] };
    const r = await f.run(data, reviewed);
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.status).toBe("secrets_required");
    expect(r.readyToImport).toBe(false);
    expect(first(r.selections).recordRefs).toEqual([]);
    expect(await f.run(data, reviewed)).toEqual(r);
    const omitted = await f.run(data, { omitWebhookRefs: ["reservation-validation"] });
    if (!omitted.ok) throw new Error("Invalid fixture");
    expect(omitted.status).toBe("ready");
    expect(omitted.readyToImport).toBe(true);
    expect(omitted.planHash).not.toBe(r.planHash);
    expect(omitted.secretSlots).toEqual([]);
  });
  it("keeps downstream model choices pending, not blocked", async () => {
    const f = previewFixture();
    f.reuse();
    const r = await f.run();
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.status).toBe("choices_required");
    expect(r.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "model_reuse_confirmation_required",
          action: "choice_required",
        }),
        expect.objectContaining({ code: "model_unresolved", action: "choice_required" }),
        expect.objectContaining({ code: "model_scope_unresolved", action: "choice_required" }),
      ]),
    );
  });
  it("keeps global status blocked when a real block coexists with pending choices", async () => {
    const f = previewFixture();
    f.reuse();
    const chatbot = f.bundle.chatbot as { type: string; appUserBinding?: string };
    chatbot.type = "specifique";
    chatbot.appUserBinding = "required";
    const r = await f.run();
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.status).toBe("blocked");
    expect(r.readyToImport).toBe(false);
    expect(r.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "model_reuse_confirmation_required",
          action: "choice_required",
        }),
        expect.objectContaining({
          code: "specific_app_user_binding_not_supported",
          action: "blocked",
        }),
      ]),
    );
  });
  it("renames a conflicting model on a copy and keeps collection keys stable", async () => {
    const f = previewFixture();
    f.reuse();
    const before = JSON.stringify(f.bundle);
    const r = await f.run(
      {},
      {},
      { ...actor, role: "admin" },
      {
        ...inherit,
        renameModels: [{ ref: "chambre-demo", key: "chambre-importee" }],
      },
    );
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.decisions).toContainEqual(
      expect.objectContaining({
        code: "model_rename_planned",
        action: "validated",
        path: "/dependencies/models/0/definition/key",
      }),
    );
    expect(JSON.stringify(f.bundle)).toBe(before);
  });
  it("never reuses an occupied explicit rename destination", async () => {
    const f = previewFixture();
    f.readers.models.findByKey = async (_org, key) =>
      key === "chambre-importee" ? { ...f.current, key } : null;
    const r = await f.run(
      {},
      {},
      { ...actor, role: "admin" },
      {
        ...inherit,
        renameModels: [{ ref: "chambre-demo", key: "chambre-importee" }],
      },
    );
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.status).toBe("blocked");
    expect(r.decisions).toContainEqual(
      expect.objectContaining({ code: "model_rename_target_unavailable", action: "blocked" }),
    );
  });
  it("reports expiration without extending the original chatbot", async () => {
    const f = previewFixture();
    const chatbot = f.bundle.chatbot as { expiresAt: string | null };
    chatbot.expiresAt = "2000-01-01T00:00:00Z";
    const r = await f.run(
      { omitRecordRefs: ["chambre-standard", "chambre-suite"] },
      { omitWebhookRefs: ["reservation-validation"] },
    );
    if (!r.ok) throw new Error("Invalid fixture");
    expect(r.status).toBe("ready");
    expect(r.decisions).toContainEqual(
      expect.objectContaining({
        code: "chatbot_expired",
        action: "warning",
        path: "/chatbot/expiresAt",
      }),
    );
    expect(chatbot.expiresAt).toBe("2000-01-01T00:00:00Z");
  });
  it("rejects caller-supplied tenant, secret values and binary payload envelope", () => {
    for (const key of ["organizationId", "secrets", "assets", "planHash"])
      expect(() => parsePreviewInput({ bundle: "{}", [key]: {} })).toThrow();
  });
});
