import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type {
  VisualTemplate,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import {
  type FunctionalInspectionReaders,
  inspectFunctionalDependencies,
} from "@/application/use-cases/chatbot-bundle/inspect-functional-dependencies";
import type { StructuralInspectionReaders } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { AiProviderModel } from "@/domain/entities/ai-model";
import type { AiProvider } from "@/domain/entities/ai-provider";
import type { Confidentialite } from "@/domain/entities/confidentialite";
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
  return { bundle, calls, provider, providers, model, policy, version, run, params, asset };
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
