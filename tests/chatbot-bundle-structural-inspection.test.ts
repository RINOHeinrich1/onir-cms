import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { FicheCollecteVersion } from "@/application/ports/fiche-collecte-repository";
import type {
  VisualTemplate,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import {
  canonicalBundleJson,
  inspectStructuralDependencies,
  type StructuralInspectionReaders,
} from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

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
  const current = new Map<string, FicheCollecte>();
  const history: FicheCollecteVersion[] = [];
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
      params: [],
      dataContracts: [],
    },
  };
  const installed = [template];
  const readers: StructuralInspectionReaders = {
    parse: parseBundle,
    sha256: (value) => createHash("sha256").update(value).digest("hex"),
    models: {
      async findByKey(org, key) {
        calls.push(`model:${org}:${key}`);
        return current.get(key) ?? null;
      },
      async listVersions(org, id) {
        calls.push(`versions:${org}:${id}`);
        return history;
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
  function reuseReservation() {
    const entry = bundle.dependencies.models.find((m) => m.ref === "reservation-demo");
    if (entry === undefined) throw new Error("Missing reservation");
    // Normalize the shape via the JSON fixture; this is a native entity double.
    const m = {
      ...entry.definition,
      id: "model-target",
      organizationId: "tenant-a",
      version: 9,
      scopeMode: "global",
      createdBy: null,
      createdAt: "",
      updatedAt: "revision-a",
    } as FicheCollecte;
    current.set(m.key, m);
    history.push({
      ...first(bundle.dependencies.modelVersions).definition,
      id: "history-target",
      ficheCollecteId: m.id,
      version: 7,
      createdBy: null,
      createdAt: "",
    } as FicheCollecteVersion);
    return m;
  }
  const run = (options: unknown = {}, who = actor) =>
    inspectStructuralDependencies(readers, who, JSON.stringify(bundle), options);
  return {
    bundle,
    calls,
    current,
    history,
    template,
    version,
    installed,
    readers,
    reuseReservation,
    run,
  };
}
describe("B03.A structural dependency inspection", () => {
  it("plans new models and historical definitions but is never ready to commit", async () => {
    const f = fixture();
    const r = await f.run();
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.readyToImport).toBe(false);
    expect(r.decisions.map((d) => d.action)).toEqual(["create", "create", "create", "reuse"]);
    expect(f.calls.every((c) => c.includes("tenant-a"))).toBe(true);
  });
  it("requires explicit reuse and maps a historical definition by content, not source number", async () => {
    const f = fixture();
    f.reuseReservation();
    const no = await f.run();
    if (!no.ok) throw new Error("Invalid bundle");
    expect(no.decisions.some((d) => d.code === "model_reuse_confirmation_required")).toBe(true);
    expect(f.calls.some((c) => c.startsWith("versions:"))).toBe(false);
    const yes = await f.run({ reuseModelRefs: ["reservation-demo"] });
    if (!yes.ok) throw new Error("Invalid bundle");
    expect(yes.targets.versions).toEqual([
      { ref: "reservation-demo-v1", modelId: "model-target", version: 7 },
    ]);
    expect(yes.exposureReviewRequired).toEqual(["reservation-demo"]);
  });
  it("blocks conflicts and never proposes overwriting a model", async () => {
    const f = fixture();
    f.reuseReservation().label = "different";
    const r = await f.run({ reuseModelRefs: ["reservation-demo"] });
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.decisions.some((d) => d.code === "model_conflict")).toBe(true);
    expect(r.targets.models).toEqual([]);
  });
  it("reuses a compatible restricted model with explicit ACL extension", async () => {
    const f = fixture();
    f.reuseReservation().scopeMode = "restricted";
    const r = await f.run({ reuseModelRefs: ["reservation-demo"] });
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.decisions.some((d) => d.code === "model_compatible_acl_extended")).toBe(true);
    expect(r.targets.models[0]?.extendAcl).toBe(true);
  });
  it("blocks foreign models and templates without disclosing target identifiers", async () => {
    const f = fixture();
    f.reuseReservation().organizationId = "tenant-b";
    f.template.ownerOrganizationId = "tenant-b";
    const r = await f.run({ reuseModelRefs: ["reservation-demo"] });
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.targets.models).toEqual([]);
    expect(r.targets.templates).toEqual([]);
    expect(JSON.stringify(r)).not.toContain("tenant-b");
    expect(JSON.stringify(r)).not.toContain("model-target");
  });
  it("blocks a missing historical definition and ambiguous matching versions", async () => {
    const f = fixture();
    f.reuseReservation();
    const row = first(f.history);
    f.history.push({ ...row, id: "duplicate", version: 8 });
    const r = await f.run({ reuseModelRefs: ["reservation-demo"] });
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.decisions.some((d) => d.code === "version_ambiguous")).toBe(true);
    f.history.length = 0;
    const r2 = await f.run({ reuseModelRefs: ["reservation-demo"] });
    if (!r2.ok) throw new Error("Invalid bundle");
    expect(r2.decisions.some((d) => d.code === "version_missing")).toBe(true);
  });
  it("requires an installed exact version and matching publisher", async () => {
    const f = fixture();
    f.version.version = "1.8.3";
    const r = await f.run();
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.decisions.some((d) => d.code === "template_install_required")).toBe(true);
    f.version.version = "1.8.2";
    f.version.manifest.publisher.id = "other";
    const r2 = await f.run();
    if (!r2.ok) throw new Error("Invalid bundle");
    expect(r2.targets.templates).toEqual([]);
  });
  it("blocks a disabled or unhealthy version and incompatible channel", async () => {
    const f = fixture();
    f.version.healthStatus = "error";
    const bad = await f.run();
    if (!bad.ok) throw new Error("Invalid bundle");
    expect(bad.targets.templates).toEqual([]);
    f.version.healthStatus = "ok";
    f.version.manifest.identificationModes = ["contact"];
    const incompatible = await f.run();
    if (!incompatible.ok) throw new Error("Invalid bundle");
    expect(incompatible.decisions.some((d) => d.code === "template_channel_incompatible")).toBe(
      true,
    );
  });
  it("checks a supplied manifest digest", async () => {
    const f = fixture();
    const dep = first(
      f.bundle.dependencies.templates,
    ) as (typeof f.bundle.dependencies.templates)[number] & { manifestSha256?: string };
    dep.manifestSha256 = "a".repeat(64);
    const r = await f.run();
    if (!r.ok) throw new Error("Invalid bundle");
    expect(r.decisions.some((d) => d.code === "template_digest_mismatch")).toBe(true);
    dep.manifestSha256 = f.readers.sha256(canonicalBundleJson(f.version.manifest));
    const r2 = await f.run();
    if (!r2.ok) throw new Error("Invalid bundle");
    expect(r2.decisions.some((d) => d.code === "template_digest_verified")).toBe(true);
  });
  it("rejects invalid options, invalid bundles and unauthorized actors before reads", async () => {
    const f = fixture();
    await expect(f.run({ organizationId: "tenant-b" })).rejects.toThrow();
    await expect(f.run({}, { ...actor, role: "lecteur" })).rejects.toThrow();
    await expect(f.run({}, { ...actor, organizationSuspended: true })).rejects.toThrow();
    await expect(
      f.run({}, { ...actor, isSuperAdmin: true, organizationId: null }),
    ).rejects.toThrow();
    const bad = await inspectStructuralDependencies(f.readers, actor, "{bad");
    expect(bad.ok).toBe(false);
    expect(f.calls).toEqual([]);
  });
});
