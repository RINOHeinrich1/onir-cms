import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { BundleStructuralWriter } from "@/application/ports/chatbot-bundle-structural-writer";
import type { AutomationInspectionReaders } from "@/application/use-cases/chatbot-bundle/inspect-webhooks-and-quotas";
import { materializeStructuralDependencies } from "@/application/use-cases/chatbot-bundle/materialize-structural-dependencies";
import { composeChatbotImport } from "@/application/use-cases/chatbot-bundle/preview-import";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import { writeBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import { planPrivateArchiveTemplate } from "@/infrastructure/chatbot-bundle/plan-private-template";
import { packageManifestDigest } from "@/infrastructure/chatbot-bundle/verify-template-package";

const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const actor: Actor = { id: "actor", organizationId: "tenant", role: "admin", isSuperAdmin: false };
const unexpected = async (): Promise<never> => {
  throw new Error("Unexpected DB access");
};
function fixture() {
  const raw = JSON.parse(readFileSync("template-kit/template/onirtech.template.json", "utf8"));
  Object.assign(raw, {
    id: "b06-private-unit",
    version: "1.0.0",
    params: [],
    dataContracts: [],
    capabilities: ["messages"],
  });
  raw.ui.entry = "index.js";
  delete raw.ui.widget;
  delete raw.editor;
  delete raw.aiSkills;
  const entry = Buffer.from("export {};");
  raw.ui.integrity = `sha256-${createHash("sha256").update(entry).digest("base64")}`;
  const manifest = validateTemplateManifest(raw);
  if (!manifest.ok) throw new Error("Invalid fixture");
  const files = new Map([
    ["onirtech.template.json", Buffer.from(JSON.stringify(raw))],
    ["index.js", entry],
  ]);
  const bytes = writeBundleTemplateZip(files);
  const dependency = {
    ref: "ui",
    publisherId: manifest.value.publisher.id,
    key: raw.id,
    version: raw.version,
    manifestSha256: packageManifestDigest(manifest.value),
    packageAssetRef: "pkg",
  };
  const doc = JSON.parse(readFileSync("docs/examples/chatbot-bundle-inform-v1.json", "utf8"));
  doc.dependencies.templates = [dependency];
  doc.dependencies.assets = [
    {
      ref: "pkg",
      kind: "template_package",
      fileName: "private.onirtech-template",
      mime: "application/zip",
      sizeBytes: bytes.length,
      sha256: hash(bytes),
      archivePath: "templates/private.onirtech-template",
    },
  ];
  doc.chatbot.channels.page.templateRef = "ui";
  const input = {
    bundle: JSON.stringify(doc),
    bindingOptions: {},
    dataOptions: {},
    webhookOptions: {},
  };
  const archive = { digest: "a".repeat(64), supplied: new Map([["pkg", bytes]]) };
  const templates = {
    listForOrganization: async () => [],
    findAssignedById: unexpected,
    findVersionForOrganization: unexpected,
    findPlatformByKey: async () => null,
    findByKeyForOrganization: async () => null,
    countOwnedByOrganization: async () => 0,
  };
  const quota: number[] = [];
  const readers: AutomationInspectionReaders = {
    parse: parseBundle,
    sha256: hash,
    sha256Bytes: hash,
    models: { findByKey: unexpected, listVersions: unexpected },
    templates,
    privacy: { findByTitre: unexpected },
    aiProviders: { list: unexpected, findById: unexpected },
    aiModels: { findByModelId: unexpected },
    bindings: { findPublished: unexpected },
    recordTargets: { findReusable: unexpected },
    chatbotCapacity: { read: async () => ({ maxChatbots: null, chatbotsCount: 0 }) },
    storageQuota: {
      assertCanStore: async (_org, size) => {
        quota.push(size);
      },
    },
    planArchiveTemplateFromBytes: (org, dep, supplied) =>
      planPrivateArchiveTemplate(templates, org, dep, supplied),
  };
  return { dependency, bytes, files, templates, input, archive, readers, quota };
}

describe("B06.B planned private archive template", () => {
  it("validates package and normalized manifest, rejects collision, quota and wrong digest", async () => {
    const f = fixture();
    const plan = await planPrivateArchiveTemplate(f.templates, "tenant", f.dependency, f.bytes);
    expect(plan?.manifest.publisher.trustLevel).toBe("community");
    expect(plan?.manifest.ui.mode).toBe("iframe");
    expect(plan?.files).toHaveLength(2);
    expect(
      await planPrivateArchiveTemplate(
        { ...f.templates, countOwnedByOrganization: async () => 10 },
        "tenant",
        f.dependency,
        f.bytes,
      ),
    ).toBeNull();
    expect(
      await planPrivateArchiveTemplate(
        f.templates,
        "tenant",
        { ...f.dependency, key: "starter" },
        f.bytes,
      ),
    ).toBeNull();
    expect(
      await planPrivateArchiveTemplate(
        f.templates,
        "tenant",
        { ...f.dependency, manifestSha256: "0".repeat(64) },
        f.bytes,
      ),
    ).toBeNull();
  });
  it("composes a stable ready plan without querying fictitious IDs and counts expanded package bytes", async () => {
    const f = fixture();
    const result = await composeChatbotImport(f.readers, actor, f.input, 0, f.archive);
    expect(result.preview.status).toBe("ready");
    if (!("inspected" in result)) throw new Error("Missing inspection");
    const structural = result.inspected.assets.records.bindings.functional.structural;
    expect(structural.targets.templates).toEqual([]);
    expect(structural.plannedTemplates).toHaveLength(1);
    expect(f.quota).toEqual([[...f.files.values()].reduce((sum, file) => sum + file.length, 0)]);
    expect((await composeChatbotImport(f.readers, actor, f.input, 0, f.archive)).preview).toEqual(
      result.preview,
    );
    expect((await composeChatbotImport(f.readers, actor, f.input, 0)).preview.status).toBe(
      "blocked",
    );
    expect(
      (
        await composeChatbotImport(
          f.readers,
          { ...actor, role: "marketeur" },
          f.input,
          0,
          f.archive,
        )
      ).preview.status,
    ).toBe("blocked");
  });
  it("only maps actual writer IDs and refuses missing physical files", async () => {
    const f = fixture();
    const composed = await composeChatbotImport(f.readers, actor, f.input, 0, f.archive);
    if (!("inspected" in composed)) throw new Error("Missing inspection");
    const plan =
      composed.inspected.assets.records.bindings.functional.structural.plannedTemplates?.[0];
    if (!plan) throw new Error("Missing plan");
    const preparedFiles = plan.files.map((file, index) => ({ ...file, key: `test-${index}` }));
    let calls = 0;
    const writer: BundleStructuralWriter = {
      createModel: unexpected,
      createHistoricalVersion: unexpected,
      createPrivacy: unexpected,
      lockModel: unexpected,
      lockVersion: unexpected,
      lockPrivacy: unexpected,
      lockTemplate: unexpected,
      async createPlannedTemplate(observed, files) {
        expect(observed).toEqual(plan);
        expect(files).toEqual(preparedFiles);
        calls++;
        return {
          templateId: "real-local-template",
          versionId: "real-local-version",
          version: "1.0.0",
        };
      },
    };
    await expect(
      materializeStructuralDependencies(
        f.readers,
        writer,
        actor,
        f.input,
        composed.preview.planHash,
        "link",
        0,
        composed,
      ),
    ).rejects.toThrow();
    expect(calls).toBe(0);
    const result = await materializeStructuralDependencies(
      f.readers,
      writer,
      actor,
      f.input,
      composed.preview.planHash,
      "link",
      0,
      composed,
      new Map([["ui", preparedFiles]]),
    );
    expect(result.mapping.templates.get("ui")).toEqual({
      templateId: "real-local-template",
      versionId: "real-local-version",
      version: "1.0.0",
    });
    expect(calls).toBe(1);
  });
});
