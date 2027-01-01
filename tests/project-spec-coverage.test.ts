import { describe, expect, it } from "vitest";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";
import {
  coverageGapCategory,
  evaluateProjectSpecCoverage,
} from "@/domain/project-bundle/spec-coverage";
import { parseProjectSpecGenerationDraft } from "@/domain/project-bundle/spec-generation";
import { buildProjectTemplateContext } from "@/domain/project-bundle/spec-template-context";
import { A2DM_SYNTHETIC_NOTE, a2dmDraft, a2dmTemplateManifest } from "./helpers/project-a2dm";

function manifest(mode: "gallery-only" | "gallery-and-collect") {
  const result = validateTemplateManifest(a2dmTemplateManifest(mode));
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

function framingFor(
  capabilities: string[],
  mode: "gallery-only" | "gallery-and-collect" = "gallery-and-collect",
): ProjectFramingResult {
  const m = manifest(mode);
  return {
    version: 1,
    status: "ready",
    brief: {
      briefVersion: 1,
      name: "A2DM Formation synthétique",
      objective: "Présenter les formations et recueillir les demandes",
      audience: "Entreprises et particuliers",
      orientation: "website",
      requestedCapabilities: capabilities,
      existingResourceRefs: [],
      preferredTemplate: null,
    },
    framing: {
      orientations: ["website", "assistant"],
      intentions: ["Présenter les formations"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "anonymous",
        requiredCapabilities: ["messages"],
        requiredContracts: m.dataContracts.map((contract) => ({
          key: contract.key,
          version: contract.version,
          provider: contract.provider ?? "fiche_model",
        })),
      },
      resourceIntents: [
        { ref: "formations", kind: "model", label: "Formation" },
        { ref: "sessions", kind: "model", label: "Session" },
        { ref: "demandes", kind: "model", label: "Demande" },
        { ref: "equipe", kind: "model", label: "Équipe" },
        { ref: "prochaines-sessions", kind: "business_view", label: "Prochaines sessions" },
      ],
      decisions: [
        { kind: "set_model_ownership", modelRef: "formations", ownershipPolicy: "shared" },
        { kind: "set_model_ownership", modelRef: "sessions", ownershipPolicy: "shared" },
        { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
        { kind: "set_model_ownership", modelRef: "equipe", ownershipPolicy: "shared" },
      ],
    },
    recommendations: [],
    inventorySummary: { templates: 1, models: 0, businessViews: 0, truncated: false },
    ai: null as unknown as ProjectFramingResult["ai"],
    revision: null as unknown as ProjectFramingResult["revision"],
    changes: [],
    acceptedDeferred: [],
    replayed: false,
  } as unknown as ProjectFramingResult;
}

function parseDraft(input: unknown, mode: "gallery-only" | "gallery-and-collect") {
  const m = manifest(mode);
  const result = parseProjectSpecGenerationDraft(input, {
    surface: "page",
    templateContracts: m.dataContracts.map((contract) => ({
      key: contract.key,
      version: contract.version,
      provider: contract.provider ?? "fiche_model",
    })),
    templateParams: m.params,
    authorizedResourceRefs: [],
    resourceModels: [],
  });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics ?? result.errors));
  return result.value;
}

describe("F6 · contexte template et couverture métier", () => {
  it("projette contrats, collections, champs requis et paramètres bornés sans troncature", () => {
    const m = manifest("gallery-and-collect");
    const projected = buildProjectTemplateContext(m);
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(A2DM_SYNTHETIC_NOTE).toContain("Natural World 1.3.0");
    expect(projected.value).toMatchObject({
      key: "a2dm-synthetic-gallery-form",
      version: "1.0.0",
      capabilities: ["messages", "theme", "data", "modelForm"],
    });
    const gallery = projected.value.dataContracts.find((contract) => contract.key === "gallery");
    expect(gallery).toMatchObject({
      key: "gallery",
      version: 1,
      provider: "fiche_model",
      requiredFields: ["items"],
      collections: [
        {
          path: "/items",
          requiredFields: ["title", "summary"],
          fields: { title: "string", summary: "string", level: "string" },
        },
      ],
    });
    expect(gallery?.schema.properties?.items?.items?.properties?.summary?.type).toBe("string");
    const sessions = projected.value.dataContracts.find((contract) => contract.key === "sessions");
    expect(sessions?.provider).toBe("business_view");
    expect(projected.value.params).toMatchObject({
      count: 3,
      items: expect.arrayContaining([
        expect.objectContaining({ key: "title", default: "A2DM Formation" }),
        expect.objectContaining({
          key: "hero",
          default: { heading: "Formations professionnelles", show_cta: true },
          properties: expect.arrayContaining([
            expect.objectContaining({ key: "heading", default: "Formations professionnelles" }),
          ]),
        }),
      ]),
    });
    const serialized = JSON.stringify(projected.value);
    expect(serialized).not.toContain("/home/");
    expect(serialized).not.toContain("@/infrastructure");
  });

  it("refuse explicitement un contexte trop volumineux au lieu de couper le JSON", () => {
    const m = manifest("gallery-and-collect");
    const tiny = buildProjectTemplateContext(m, { maxBytes: 50 });
    expect(tiny.ok).toBe(false);
    if (tiny.ok) return;
    expect(tiny.diagnostics[0]).toMatchObject({ code: "template_context_too_large" });
  });

  it("prouve catalogue, sessions, demande native et assistant ; refuse les contrôles négatifs", () => {
    const m = manifest("gallery-and-collect");
    const draft = parseDraft(
      a2dmDraft({ galleryBinding: true, sessionsView: true, collectModel: true }),
      "gallery-and-collect",
    );
    const coverage = evaluateProjectSpecCoverage({
      framing: framingFor([
        "website",
        "business_models",
        "lead_capture",
        "business_views",
        "assistant",
      ]),
      draft,
      aliasToKey: new Map(),
      manifest: m,
    });
    expect(coverage.complete).toBe(true);
    expect(coverage.capabilities).toEqual(
      expect.arrayContaining([
        { capability: "lead_capture", covered: true, reason: null },
        { capability: "business_models", covered: true, reason: null },
        { capability: "business_views", covered: true, reason: null },
        { capability: "assistant", covered: true, reason: null },
      ]),
    );
    expect(coverage.mandatoryContracts).toEqual([
      { key: "gallery", version: 1, provider: "fiche_model", bound: true, via: "fiche-model-1" },
      { key: "sessions", version: 1, provider: "business_view", bound: true, via: "view-1" },
    ]);
    expect(coverage.evidence?.find((entry) => entry.capability === "lead_capture")).toMatchObject({
      surface: "page",
      resourceRefs: ["formations", "sessions", "equipe", "demandes"],
      contracts: ["fiche_model:gallery@1", "business_view:sessions@1"],
    });

    // Zéro binding de galerie => diagnostic ciblé obligatoire.
    const noGallery = parseDraft(
      a2dmDraft({ galleryBinding: false, sessionsView: true, collectModel: true }),
      "gallery-and-collect",
    );
    const unbound = evaluateProjectSpecCoverage({
      framing: framingFor(["website"]),
      draft: noGallery,
      aliasToKey: new Map(),
      manifest: m,
    });
    expect(unbound.complete).toBe(false);
    expect(unbound.blocking.map((gap) => gap.code)).toContain("mandatory_contract_unbound");
    expect(coverageGapCategory(unbound.blocking[0]!, unbound)).toBe("draft");

    // La capacité data seule ne prouve pas la collecte : formulaire natif requis.
    const galleryOnlyManifest = manifest("gallery-only");
    const collectWithoutForm = evaluateProjectSpecCoverage({
      framing: framingFor(["lead_capture"], "gallery-only"),
      draft: parseDraft(a2dmDraft({ galleryBinding: true }), "gallery-only"),
      aliasToKey: new Map(),
      manifest: galleryOnlyManifest,
    });
    expect(collectWithoutForm.complete).toBe(false);
    expect(
      collectWithoutForm.capabilities.find((entry) => entry.capability === "lead_capture"),
    ).toEqual({ capability: "lead_capture", covered: false, reason: "template_form_missing" });
    expect(
      coverageGapCategory(
        collectWithoutForm.blocking.find((gap) => gap.code === "capability_not_covered")!,
        collectWithoutForm,
      ),
    ).toBe("template");
  });

  it("signale une clarification si deux modèles ont un rôle ambigu au lieu de choisir", () => {
    const m = manifest("gallery-and-collect");
    const draftRaw = a2dmDraft({ galleryBinding: true, sessionsView: true, collectModel: true });
    const formations = draftRaw.models.find((model) => model.key === "formations")!;
    const twin = {
      ...JSON.parse(JSON.stringify(formations)),
      key: "formations-bis",
      label: "Formation bis",
    };
    draftRaw.models.push(twin);
    draftRaw.sources.push({
      modelKey: "formations-bis",
      enabled: true,
      mode: "all",
      fieldUsage: { titre: "context", resume: "context" },
      recordRefs: [],
    });
    const draft = parseDraft(draftRaw, "gallery-and-collect");
    const framing = framingFor(["lead_capture"]);
    // Accepter le modèle supplémentaire comme intention confirmée.
    (framing.framing.resourceIntents as unknown[]).push({
      ref: "formations-bis",
      kind: "model",
      label: "Formation bis",
    });
    (framing.framing.decisions as unknown[]).push({
      kind: "set_model_ownership",
      modelRef: "formations-bis",
      ownershipPolicy: "shared",
    });
    const coverage = evaluateProjectSpecCoverage({
      framing,
      draft,
      aliasToKey: new Map(),
      manifest: m,
    });
    expect(coverage.complete).toBe(false);
    expect(coverage.blocking.some((gap) => gap.code === "capability_role_ambiguous")).toBe(true);
    expect(
      coverageGapCategory(
        coverage.blocking.find((gap) => gap.code === "capability_role_ambiguous")!,
        coverage,
      ),
    ).toBe("resolution");
  });

  it("les paramètres absents conservent les défauts du manifeste pendant l'assemblage", () => {
    const m = manifest("gallery-and-collect");
    expect(m.params.find((param) => param.key === "title")?.default).toBe("A2DM Formation");
  });
});
