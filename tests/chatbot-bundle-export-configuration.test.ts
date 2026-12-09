import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import {
  type ConfigurationGraphReader,
  exportConfigurationGraph,
} from "@/application/use-cases/chatbot-bundle/export-configuration-graph";
import type { ChatbotConfig, FicheDefinition } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

const org = "tenant-a-internal";
const link = "link-a-internal";
const actor: Actor = {
  id: "actor-internal",
  role: "marketeur",
  organizationId: org,
  isSuperAdmin: false,
};
function model(key: string): FicheCollecte {
  return {
    id: `internal-${key}`,
    organizationId: org,
    key,
    label: key,
    description: "",
    intent: "",
    fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
    statuses: [],
    renderTemplate: "{{nom}}",
    instructions: "",
    version: 2,
    createdBy: "creator-internal",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}
function history(m: FicheCollecte): FicheCollecteVersion {
  return {
    id: "historical-id-internal",
    ficheCollecteId: m.id,
    version: 1,
    key: m.key,
    label: "Ancienne définition",
    description: m.description,
    intent: m.intent,
    fields: [{ name: "ancien", label: "Ancien", type: "text", required: true }],
    statuses: [],
    renderTemplate: "{{ancien}}",
    instructions: "",
    createdBy: m.createdBy,
    createdAt: m.createdAt,
  };
}
function fixture() {
  const root = model("catalogue");
  const child = model("adresse");
  root.fields.push({
    name: "adresse",
    label: "Adresse",
    type: "fiche",
    ficheKey: child.key,
    required: false,
  });
  root.scopeMode = "restricted";
  root.chatLinkIds = [link, "other-link-internal"];
  root.defaultScopeMode = "restricted";
  root.defaultChatLinkIds = ["other-link-internal"];
  const historical = history(root);
  const fiche: FicheDefinition = {
    key: historical.key,
    label: historical.label,
    description: historical.description,
    intent: historical.intent,
    fields: historical.fields,
    statuses: historical.statuses,
    renderTemplate: historical.renderTemplate,
    instructions: historical.instructions,
    sourceFicheId: root.id,
    sourceVersion: historical.version,
  };
  const config: ChatbotConfig = {
    id: "config-internal",
    organizationId: org,
    chatLinkId: link,
    version: 7,
    createdBy: "actor-internal",
    createdAt: root.createdAt,
    mission: "hybrid",
    behaviorMode: "expert",
    collectionMode: "ai",
    systemPrompt: "Assistant de démonstration",
    simple: {
      role: "Assistant",
      objective: "Informer",
      language: { mode: "auto" },
      tone: "",
      guardrails: [],
      extraInstructions: "",
    },
    fiches: [fiche],
    dataSelection: { mode: "all", connaissanceIds: [], mediaIds: [] },
    informationSources: {
      ...defaultChatbotInformationSources(),
      dataSources: {
        models: {
          catalogue: {
            enabled: true,
            mode: "selected",
            ficheIds: ["record-id-internal", "record-id-2-internal"],
            publicFields: ["nom"],
          },
        },
      },
    },
  };
  const calls: string[] = [];
  const catalog = [root, child];
  const reader: ConfigurationGraphReader = {
    async findById(tenant, id) {
      calls.push(tenant);
      return catalog.find((m) => m.id === id) ?? null;
    },
    async findByKey(tenant, key) {
      calls.push(tenant);
      return catalog.find((m) => m.key === key) ?? null;
    },
    async findVersion(tenant, id, v) {
      calls.push(tenant);
      return id === root.id && v === 1 ? historical : null;
    },
  };
  return {
    config,
    root,
    child,
    historical,
    reader,
    calls,
    sources: config.informationSources?.dataSources?.models,
  };
}
function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("Missing fixture");
  return item;
}
async function refuses(run: () => Promise<unknown>) {
  let rejected = false;
  try {
    await run();
  } catch {
    rejected = true;
  }
  expect(rejected).toBe(true);
}
describe("B02.A — configuration graph (no records)", () => {
  it("projects a historical snapshot and native model dependencies without internal IDs", async () => {
    const f = fixture();
    const graph = await exportConfigurationGraph(f.reader, actor, link, f.config);
    expect(graph.models.map((m) => m.ref)).toEqual(["adresse", "catalogue"]);
    expect(first(graph.modelVersions).definition.fields).toEqual(f.historical.fields);
    expect(first(graph.config.fiches).fields).toEqual(f.historical.fields);
    expect(first(graph.config.fiches).sourceModelVersionRef).toBe(first(graph.modelVersions).ref);
    expect(graph.recordReferences).toEqual([
      { ref: "record-1", modelRef: "catalogue" },
      { ref: "record-2", modelRef: "catalogue" },
    ]);
    expect(graph.config.informationSources.dataSources.models.catalogue?.fieldUsage).toEqual({
      nom: "context_and_source",
      adresse: "context",
      "adresse.nom": "context",
    });
    expect(graph.models.find((m) => m.ref === "catalogue")?.scope).toEqual({
      mode: "restricted",
      links: ["self"],
    });
    expect(graph.models.find((m) => m.ref === "catalogue")?.defaultScope).toEqual({
      mode: "restricted",
      links: [],
    });
    expect(JSON.stringify(graph).includes("-internal")).toBe(false);
    expect(f.calls.every((tenant) => tenant === org)).toBe(true);
    // Compose only in the test with the pre-existing hotel envelope: B02.A is not a whole exporter.
    const bundle = {
      ...example,
      chatbot: { ...example.chatbot, config: graph.config },
      dependencies: {
        ...example.dependencies,
        models: graph.models,
        modelVersions: graph.modelVersions,
        recordReferences: graph.recordReferences,
        secrets: [],
      },
      records: [],
      bindings: [],
      webhooks: [],
    };
    expect(parseBundle(JSON.stringify(bundle)).ok).toBe(true);
  });
  it("keeps explicit empty field policy and selected empty distinct from all", async () => {
    const f = fixture();
    if (f.sources === undefined) throw new Error("Missing source fixture");
    f.sources.catalogue = { enabled: true, mode: "selected", ficheIds: [], fieldUsage: {} };
    const empty = await exportConfigurationGraph(f.reader, actor, link, f.config);
    expect(empty.config.informationSources.dataSources.models.catalogue).toEqual({
      enabled: true,
      mode: "selected",
      recordRefs: [],
      fieldUsage: {},
    });
    f.sources.catalogue = {
      enabled: true,
      mode: "all",
      ficheIds: ["record-id-internal"],
      fieldUsage: {},
    };
    const all = await exportConfigurationGraph(f.reader, actor, link, f.config);
    expect(all.recordReferences).toEqual([]);
    expect(all.config.informationSources.dataSources.models.catalogue).toEqual({
      enabled: true,
      mode: "all",
      fieldUsage: {},
    });
  });
  it("allows admin and active super-admin and produces deterministic references", async () => {
    const f = fixture();
    const a = await exportConfigurationGraph(f.reader, { ...actor, role: "admin" }, link, f.config);
    const b = await exportConfigurationGraph(
      f.reader,
      { ...actor, role: null, isSuperAdmin: true },
      link,
      f.config,
    );
    expect(a).toEqual(b);
  });
  it("deduplicates historical dependencies across snapshots", async () => {
    const f = fixture();
    f.config.fiches.push({ ...first(f.config.fiches), key: "autre-collecte" });
    const graph = await exportConfigurationGraph(f.reader, actor, link, f.config);
    expect(graph.modelVersions.length).toBe(1);
    expect(graph.config.fiches.map((fiche) => fiche.sourceModelVersionRef)).toEqual([
      "version-1",
      "version-1",
    ]);
  });
  it("does not export identifiers of scopes belonging to other chatbots", async () => {
    const f = fixture();
    f.root.chatLinkIds = ["other-link-internal"];
    const graph = await exportConfigurationGraph(f.reader, actor, link, f.config);
    expect(graph.models.find((m) => m.ref === "catalogue")?.scope).toEqual({
      mode: "restricted",
      links: [],
    });
  });
  it("rejects other roles and inactive tenants before repository reads", async () => {
    for (const denied of [
      { ...actor, role: "lecteur" as const },
      { ...actor, role: "operateur" as const },
      { ...actor, role: "utilisateur_assistant" as const },
      { ...actor, organizationSuspended: true },
      { ...actor, role: null, isSuperAdmin: true, organizationId: null },
    ]) {
      const f = fixture();
      await refuses(() => exportConfigurationGraph(f.reader, denied, link, f.config));
      expect(f.calls).toEqual([]);
    }
  });
  it("rejects a foreign configuration before reading any model", async () => {
    const f = fixture();
    f.config.organizationId = "tenant-b";
    await refuses(() => exportConfigurationGraph(f.reader, actor, link, f.config));
    expect(f.calls).toEqual([]);
  });
  it("rejects a foreign model even if the reader returns it", async () => {
    const f = fixture();
    f.child.organizationId = "tenant-b";
    await refuses(() => exportConfigurationGraph(f.reader, actor, link, f.config));
  });
  it("rejects historical version mismatch rather than using the current version", async () => {
    const f = fixture();
    f.historical.ficheCollecteId = f.child.id;
    await refuses(() => exportConfigurationGraph(f.reader, actor, link, f.config));
  });
  it("rejects cycles and missing child models", async () => {
    const f = fixture();
    f.child.fields.push({
      name: "parent",
      label: "Parent",
      type: "fiche",
      required: false,
      ficheKey: f.root.key,
    });
    await refuses(() => exportConfigurationGraph(f.reader, actor, link, f.config));
    const other = fixture();
    other.child.key = "absent";
    await refuses(() => exportConfigurationGraph(other.reader, actor, link, other.config));
  });
  it("rejects a stale explicit field policy instead of silently widening it", async () => {
    const f = fixture();
    if (f.sources === undefined) throw new Error("Missing source fixture");
    f.sources.catalogue = {
      enabled: true,
      mode: "all",
      ficheIds: [],
      fieldUsage: { missing: "context" },
    };
    await refuses(() => exportConfigurationGraph(f.reader, actor, link, f.config));
  });
  it("rejects legacy configurations rather than inventing migration semantics", async () => {
    const f = fixture();
    delete f.config.mission;
    await refuses(() => exportConfigurationGraph(f.reader, actor, link, f.config));
  });
});
