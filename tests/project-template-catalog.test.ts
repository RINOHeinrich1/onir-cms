import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { readCatalogBody } from "@/app/api/_lib/project-template-catalog-body";
import type { Actor } from "@/application/actor";
import {
  listProjectTemplateCatalog,
  publishKnownTemplate,
} from "@/application/use-cases/visual-templates/project-template-catalog";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import {
  type CatalogCriteria,
  type CatalogRevision,
  parseCatalogCriteria,
  parseCatalogPublication,
  projectTemplateCatalog,
} from "@/domain/project-template-catalog";
import { validateTemplateRecommendation } from "@/domain/template-recommendation";
import { defineManifest, type TemplateManifestInput } from "../packages/template-sdk/src/manifest";
import {
  catalogManifest,
  ENTRY,
  importedRow,
  recommendation,
} from "./helpers/project-template-catalog";

const criteria: CatalogCriteria = {
  surface: "page",
  identificationMode: "registered",
  requiredCapabilities: ["data"],
  requiredParams: [{ key: "title", type: "string" }],
  requiredContracts: [{ key: "sales", provider: "business_view", version: 1 }],
};
const known: CatalogRevision = {
  publisherId: "onirtech",
  key: "catalog-test",
  version: "1.0.0",
  name: "Connu",
  description: "",
  revision: 1,
  active: true,
  recommendation: { scope: "generalist" },
};
const projection = (input: Partial<Parameters<typeof projectTemplateCatalog>[0]> = {}) =>
  projectTemplateCatalog({
    organizationId: "org-a",
    canInstall: true,
    canCreate: true,
    imported: [],
    known: [],
    criteria,
    ...input,
  });
const actor: Actor = { id: "user", organizationId: "org-a", role: "admin", isSuperAdmin: false };

describe("Métadonnées facultatives de recommandation", () => {
  it("un manifeste historique reste identique et n'acquiert aucune recommandation implicite", () => {
    const raw = catalogManifest();
    const validated = validateTemplateManifest(raw);
    expect(validated.ok).toBe(true);
    if (!validated.ok) throw new Error("manifest");
    expect(validated.value).not.toHaveProperty("recommendation");
    const entry = projection({ imported: [importedRow()] })[0];
    expect(entry).toMatchObject({
      recommendation: null,
      compatibility: "compatible",
      selectable: true,
    });
    expect(entry?.manifestSha256).toBe(importedRow().manifestSha256);
  });
  it.each(["template", "template-immersive"])("manifeste réel historique du dépôt : %s", (dir) => {
    const raw = JSON.parse(
      readFileSync(join("template-kit", dir, "onirtech.template.json"), "utf8"),
    );
    const row = importedRow(raw.id, { version: raw.version }, { ...raw, data: raw.data });
    expect(
      projection({
        imported: [row],
        criteria: {
          surface: "page",
          identificationMode: "anonymous",
          requiredCapabilities: ["messages"],
          requiredContracts: [],
        },
      })[0],
    ).toMatchObject({
      knowledge: "verified_manifest",
      availability: "installed",
      recommendation: null,
      compatibility: "compatible",
      selectable: true,
    });
  });
  it("préserve des orientations multiples, sans exiger de secteur", () => {
    expect(validateTemplateRecommendation(recommendation)).toEqual({
      ok: true,
      value: recommendation,
    });
    const result = validateTemplateManifest(catalogManifest("catalog-test", { recommendation }));
    expect(result).toMatchObject({ ok: true, value: { recommendation } });
  });
  it("admet une spécialisation sans en faire une exclusion métier", () => {
    const specialized = { scope: "specialized", industries: ["Hôtellerie"] };
    const entry = projection({
      imported: [importedRow("catalog-test", {}, { recommendation: specialized })],
    })[0];
    expect(entry).toMatchObject({
      recommendation: specialized,
      compatibility: "compatible",
      selectable: true,
    });
  });
  it.each([
    null,
    [],
    {},
    { scope: "specialized" },
    { scope: "generalist", installed: true },
    { scope: "generalist", orientations: ["unknown"] },
    { scope: "generalist", orientations: ["website", "website"] },
    { scope: "generalist", keywords: ["a", "A"] },
    { scope: "generalist", industries: [" "] },
    { scope: "generalist", audiences: ["a\nb"] },
    { scope: "generalist", keywords: ["a".repeat(121)] },
    { scope: "generalist", useCases: Array.from({ length: 13 }, (_, i) => String(i)) },
    { scope: "generalist", keywords: "foo" },
    { scope: "generalist", capabilities: ["data"] },
  ])("rejette une métadonnée invalide : %j", (value) => {
    expect(validateTemplateRecommendation(value).ok).toBe(false);
    expect(
      validateTemplateManifest(catalogManifest("catalog-test", { recommendation: value })).ok,
    ).toBe(false);
  });
  it("SDK : clone et gèle les métadonnées, modes et usages, sans modifier l'appelant", () => {
    const input = catalogManifest();
    const hints = { scope: "generalist" as const, keywords: ["libre"] };
    const modes = ["registered" as const];
    const usecases = ["website", "ai_assistant"] as const;
    const sdk = defineManifest({
      ...input,
      recommendation: hints,
      identificationModes: modes,
      supportedUsecase: usecases,
    } as unknown as TemplateManifestInput);
    expect(sdk.recommendation).toEqual(hints);
    expect(Object.isFrozen(sdk.recommendation?.keywords)).toBe(true);
    expect(Object.isFrozen(hints.keywords)).toBe(false);
    expect(sdk.identificationModes).toEqual(modes);
    expect(Object.isFrozen(modes)).toBe(false);
    expect(sdk.supportedUsecase).toEqual(usecases);
    expect(Object.isFrozen(sdk.supportedUsecase)).toBe(true);
    expect(Object.isFrozen(usecases)).toBe(false);
    expect(validateTemplateManifest({ ...sdk, ui: input.ui })).toMatchObject({
      ok: true,
      value: { recommendation: hints, identificationModes: modes, supportedUsecase: usecases },
    });
  });
  it.each([
    "packages/create-onirtech-template/tools/onirtech-template.mjs",
    "template-kit/bin/onirtech-template.mjs",
  ])("CLI validate/pack préserve les métadonnées : %s", (cli) => {
    const dir = mkdtempSync(join(tmpdir(), "onir-catalog-"));
    const run = (command: string) =>
      spawnSync(process.execPath, [resolve(cli), command, "."], { cwd: dir, encoding: "utf8" });
    try {
      writeFileSync(join(dir, "index.js"), ENTRY);
      const manifestFile = join(dir, "onirtech.template.json");
      const usecases = ["website", "ai_assistant"];
      writeFileSync(
        manifestFile,
        JSON.stringify(
          catalogManifest("catalog-test", { recommendation, supportedUsecase: usecases }),
        ),
      );
      expect(run("validate").status).toBe(0);
      expect(run("pack").status).toBe(0);
      const zip = unzipSync(
        readFileSync(join(dir, "release/catalog-test-1.0.0.onirtech-template")),
      );
      const packedManifest = zip["onirtech.template.json"];
      if (!packedManifest) throw new Error("Manifeste absent du package");
      const packed = JSON.parse(strFromU8(packedManifest));
      expect(packed.recommendation).toEqual(recommendation);
      expect(packed.supportedUsecase).toEqual(usecases);
      writeFileSync(
        manifestFile,
        JSON.stringify(
          catalogManifest("catalog-test", { recommendation: { scope: "specialized" } }),
        ),
      );
      const invalid = run("validate");
      expect(invalid.status).not.toBe(0);
      expect(invalid.stderr).toContain("recommendation");
      for (const supportedUsecase of [[], ["website", "website"], ["inconnu"]]) {
        writeFileSync(
          manifestFile,
          JSON.stringify(catalogManifest("catalog-test", { supportedUsecase })),
        );
        const rejected = run("validate");
        expect(rejected.status).not.toBe(0);
        expect(rejected.stderr).toContain("supportedUsecase");
      }
      writeFileSync(manifestFile, JSON.stringify(catalogManifest()));
      expect(run("validate").status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Catalogue par version : faits distincts et refus sûrs", () => {
  it("connu sans package : suggestion uniquement", () => {
    expect(projection({ known: [known] })[0]).toMatchObject({
      knowledge: "descriptive_only",
      availability: "known_without_package",
      compatibility: "unknown",
      templateId: null,
      versionId: null,
      technical: null,
      installationAllowed: false,
      selectable: false,
    });
  });
  it("version importée exacte fait foi sur le descripteur, même désactivée", () => {
    const entries = projection({
      known: [known],
      imported: [importedRow("catalog-test", { versionDisabled: true })],
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      knowledge: "verified_manifest",
      availability: "installed",
      compatibility: "incompatible",
      selectable: false,
      diagnostics: ["version_disabled"],
    });
  });
  it("disponibilité physique et droits d'installation/création séparés", () => {
    const available = importedRow("catalog-test", { assigned: false });
    expect(projection({ imported: [available] })[0]).toMatchObject({
      availability: "available",
      installationAllowed: true,
      selectable: false,
    });
    expect(projection({ imported: [available], canInstall: false })[0]).toMatchObject({
      availability: "available",
      installationAllowed: false,
      selectable: false,
    });
    expect(
      projection({ imported: [importedRow()], canInstall: false, canCreate: true })[0]?.selectable,
    ).toBe(true);
    expect(projection({ imported: [importedRow()], canCreate: false })[0]?.selectable).toBe(false);
  });
  it("deux organisations : masque même une assignation privée incohérente", () => {
    const own = importedRow("own", { ownerOrganizationId: "org-a" });
    const other = importedRow("foreign", { ownerOrganizationId: "org-b" });
    expect(projection({ imported: [own, other] }).map((e) => e.key)).toEqual(["own"]);
    expect(
      projection({ organizationId: "org-b", imported: [own, other] }).map((e) => e.key),
    ).toEqual(["foreign"]);
  });
  it("même identité privée ne fait pas foi pour une publication plateforme", () => {
    expect(
      projection({
        imported: [importedRow("catalog-test", { ownerOrganizationId: "org-a" })],
        known: [known],
      }),
    ).toHaveLength(2);
  });
  it("collision identité et retrait : aucun contournement", () => {
    expect(
      projection({ imported: [importedRow()], known: [{ ...known, publisherId: "other" }] }).find(
        (e) => e.publisherId === "other",
      ),
    ).toMatchObject({
      availability: "unavailable",
      compatibility: "incompatible",
      selectable: false,
    });
    expect(projection({ known: [{ ...known, active: false }] })).toEqual([]);
  });
  it.each([
    [{ templateDisabled: true }, "template_disabled"],
    [{ versionDisabled: true }, "version_disabled"],
    [{ healthStatus: "error" }, "version_health_error"],
    [{ hostProtocol: "old" }, "host_protocol_incompatible"],
    [{ mode: "iframe" }, "manifest_invalid"],
    [{ manifest: {} }, "manifest_invalid"],
  ] as const)("incompatible pour %j", (override, diagnostic) => {
    const entry = projection({
      imported: [importedRow("catalog-test", { ...override, assigned: false })],
    })[0];
    expect(entry).toMatchObject({
      compatibility: "incompatible",
      installationAllowed: false,
      selectable: false,
    });
    expect(entry?.diagnostics).toContain(diagnostic);
  });
  it("unknown reste un état non testé, distinct de la compatibilité", () => {
    const row = importedRow("catalog-test", { healthStatus: "unknown" });
    expect(projection({ imported: [row] })[0]).toMatchObject({
      compatibility: "compatible",
      selectable: true,
      healthStatus: "unknown",
      diagnostics: expect.arrayContaining(["version_health_unknown"]),
    });
    expect(
      projection({ imported: [{ ...row, assigned: false }], canInstall: false })[0],
    ).toMatchObject({ selectable: false, installationAllowed: false });
    expect(projection({ imported: [{ ...row, manifest: {} }] })[0]).toMatchObject({
      compatibility: "incompatible",
      selectable: false,
      diagnostics: expect.arrayContaining(["manifest_invalid"]),
    });
    for (const patch of [
      { versionDisabled: true },
      { templateDisabled: true },
      { healthStatus: "invalid" },
      { healthStatus: "error" },
    ])
      expect(projection({ imported: [{ ...row, ...patch }] })[0]).toMatchObject({
        compatibility: "incompatible",
        selectable: false,
      });
  });
  it("sans critères, la compatibilité reste inconnue", () => {
    expect(
      projectTemplateCatalog({
        organizationId: "org-a",
        canInstall: true,
        canCreate: true,
        imported: [importedRow()],
        known: [],
      })[0],
    ).toMatchObject({
      compatibility: "unknown",
      selectable: false,
    });
  });
  it.each([
    [{ surface: "widget" }, "surface_unsupported"],
    [{ identificationMode: "otp" }, "identification_unsupported"],
    [{ requiredCapabilities: ["accountProfile"] }, "capability_missing"],
    [{ requiredParams: [{ key: "title", type: "number" }] }, "parameter_missing"],
    [
      { requiredContracts: [{ key: "sales", version: 2, provider: "business_view" }] },
      "data_contract_missing",
    ],
    [
      { requiredContracts: [{ key: "sales", version: 1, provider: "fiche_model" }] },
      "data_contract_missing",
    ],
  ])("exigence technique non satisfaite : %j", (override, diagnostic) => {
    const entry = projection({
      imported: [importedRow()],
      criteria: { ...criteria, ...override } as CatalogCriteria,
    })[0];
    expect(entry?.compatibility).toBe("incompatible");
    expect(entry?.diagnostics).toContain(diagnostic);
  });
  it("critères et publication stricts, aucune autorité issue du client", () => {
    const { revision, ...description } = known;
    const valid = { ...description, expectedRevision: revision - 1 };
    expect(parseCatalogPublication(valid)).not.toBeNull();
    for (const override of [
      { active: false },
      { packageUrl: "https://example.test/a" },
      { organizationId: "foreign" },
      { capabilities: ["data"] },
      { expectedRevision: -1 },
    ])
      expect(parseCatalogPublication({ ...valid, ...override })).toBeNull();
    expect(parseCatalogCriteria(criteria)).toEqual(criteria);
    expect(parseCatalogCriteria({ ...criteria, organizationId: "foreign" })).toBeNull();
    expect(
      parseCatalogCriteria({
        ...criteria,
        requiredContracts: [criteria.requiredContracts[0], criteria.requiredContracts[0]],
      }),
    ).toBeNull();
  });
  it("autorisations au use case avant accès au repository", async () => {
    const reader = {
      listVisibleVersions: vi.fn(async () => [importedRow()]),
      listKnownRevisions: vi.fn(async () => []),
    };
    const writer = { appendRevision: vi.fn(async () => known) };
    await expect(
      listProjectTemplateCatalog(reader, { ...actor, organizationSuspended: true }),
    ).rejects.toThrow();
    await expect(
      listProjectTemplateCatalog(reader, { ...actor, organizationId: null, role: null }),
    ).rejects.toThrow();
    expect(reader.listVisibleVersions).not.toHaveBeenCalled();
    const entries = await listProjectTemplateCatalog(
      reader,
      { ...actor, role: "lecteur" },
      criteria,
    );
    expect(entries[0]?.selectable).toBe(false);
    expect(reader.listVisibleVersions).toHaveBeenCalledWith("org-a");
    await expect(publishKnownTemplate(writer, actor, {})).rejects.toThrow();
    expect(writer.appendRevision).not.toHaveBeenCalled();
    const { revision, ...descriptor } = known;
    await expect(
      publishKnownTemplate(
        writer,
        { ...actor, isSuperAdmin: true },
        { ...descriptor, expectedRevision: revision - 1 },
      ),
    ).resolves.toEqual(known);
    expect(writer.appendRevision).toHaveBeenCalledOnce();
  });
});

describe("Corps HTTP borné", () => {
  const request = (body: string, type = "application/json") =>
    new Request("http://localhost/catalog", {
      method: "POST",
      headers: { "content-type": type },
      body,
    });
  it("accepte JSON explicite", async () => {
    await expect(
      readCatalogBody(request('{"active":true}', "application/json; charset=utf-8")),
    ).resolves.toEqual({ active: true });
  });
  it("refuse requêtes simples et JSON invalide", async () => {
    await expect(readCatalogBody(request('{"active":true}', "text/plain"))).rejects.toThrow();
    await expect(readCatalogBody(request("{"))).rejects.toThrow();
  });
  it("refuse un corps trop volumineux même sans Content-Length", async () => {
    await expect(
      readCatalogBody(request(JSON.stringify({ name: "x".repeat(33 * 1024) }))),
    ).rejects.toThrow();
  });
});
