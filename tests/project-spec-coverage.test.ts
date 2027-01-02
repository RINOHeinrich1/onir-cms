import { describe, expect, it } from "vitest";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";
import { selectCollectionTarget } from "@/domain/project-bundle/collection-recovery";
import { qualifyRenderings, renderingPolicy } from "@/domain/project-bundle/creation-rendering";
import {
  coverageGapCategory,
  evaluateProjectSpecCoverage,
} from "@/domain/project-bundle/spec-coverage";
import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";
import { parseProjectSpecGenerationDraft } from "@/domain/project-bundle/spec-generation";
import { buildProjectTemplateContext } from "@/domain/project-bundle/spec-template-context";
import type { ProjectTemplateCatalogEntry } from "@/domain/project-template-catalog";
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
        { capability: "data_collection", covered: true, reason: null },
        { capability: "business_models", covered: true, reason: null },
        { capability: "business_views", covered: true, reason: null },
        { capability: "assistant", covered: true, reason: null },
      ]),
    );
    expect(coverage.mandatoryContracts).toEqual([
      { key: "gallery", version: 1, provider: "fiche_model", bound: true, via: "fiche-model-1" },
      { key: "sessions", version: 1, provider: "business_view", bound: true, via: "view-1" },
    ]);
    expect(
      coverage.evidence?.find((entry) => entry.capability === "data_collection"),
    ).toMatchObject({
      surface: "page",
      resourceRefs: ["demandes"],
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
      collectWithoutForm.capabilities.find((entry) => entry.capability === "data_collection"),
    ).toEqual({ capability: "data_collection", covered: false, reason: "template_form_missing" });
    expect(
      coverageGapCategory(
        collectWithoutForm.blocking.find((gap) => gap.code === "capability_not_covered")!,
        collectWithoutForm,
      ),
    ).toBe("template");
  });

  it("respecte la destination déclarée même avec deux schémas identiques", () => {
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
    expect(coverage.complete).toBe(true);
    expect(coverage.evidence.find((e) => e.capability === "data_collection")?.resourceRefs).toEqual(
      ["demandes"],
    );
    const { collectionModelKeys: _keys, ...project } = draft.project;
    const unresolved = evaluateProjectSpecCoverage({
      framing,
      draft: { ...draft, project },
      aliasToKey: new Map(),
      manifest: m,
    });
    expect(unresolved.capabilities[0]?.reason).toBe("collection_target_required");
    const gap = unresolved.blocking[0];
    if (!gap) throw new Error("Blocage de collecte absent");
    expect(coverageGapCategory(gap, unresolved)).toBe("resolution");
  });

  it("A2DM : une galerie lit, le chat collecte, une exigence de formulaire reste contraignante", () => {
    const framing = framingFor(
      ["website", "assistant", "public_chat", "business_models", "lead_capture", "data_collection"],
      "gallery-only",
    );
    const m = manifest("gallery-only");
    const raw = a2dmDraft({ galleryBinding: true, collectModel: true });
    const draft = parseDraft(raw, "gallery-only");
    const simple = {
      ...framing,
      framing: {
        ...framing.framing,
        resourceIntents: framing.framing.resourceIntents.filter((r) => r.kind === "model"),
      },
    };
    const evaluate = (project: typeof draft.project) =>
      evaluateProjectSpecCoverage({
        framing: simple,
        draft: { ...draft, project },
        aliasToKey: new Map(),
        manifest: m,
      });
    expect(evaluate(draft.project).complete).toBe(true);
    expect(evaluate({ ...draft.project, mission: "inform" }).capabilities.at(-1)?.reason).toBe(
      "collection_mission_not_requested",
    );
    expect(
      evaluate({ ...draft.project, collectionMode: "semi_heuristic" }).capabilities.at(-1)?.reason,
    ).toBe("collection_chat_mode_missing");
    simple.framing.criteria.requiredCapabilities.push("modelForm");
    expect(evaluate(draft.project).capabilities.at(-1)?.reason).toBe("template_form_missing");
    expect(() =>
      parseDraft(
        { ...raw, project: { ...raw.project, collectionModelKeys: ["absent"] } },
        "gallery-only",
      ),
    ).toThrow();
  });

  it("assistant natif : les fiches ne requièrent aucun contrat visuel, la vue exige un attachement chat autorisé", () => {
    const framing = framingFor(["assistant", "business_models", "business_views"]);
    framing.framing.criteria.requiredContracts = [];
    const raw = a2dmDraft({ galleryBinding: false, sessionsView: true, collectModel: true });
    const first = raw.views[0];
    if (!first) throw new Error("Vue de test absente");
    const chat = {
      ...raw,
      views: [
        {
          ...first,
          binding: {
            surface: "chat",
            contractKey: null,
            attachment: { ...first.binding.attachment, surfaces: ["chat"] },
          },
        },
      ],
    };
    const draft = parseDraft(chat, "gallery-and-collect");
    const original = chat.views[0];
    const parsedView = draft.views[0];
    if (!parsedView || !original) throw new Error("Vue de test absente après validation");
    const input = { framing, draft, aliasToKey: new Map<string, string>(), manifest: null };
    expect(evaluateProjectSpecCoverage(input).complete).toBe(false);
    expect(evaluateProjectSpecCoverage({ ...input, chatViewsEnabled: true }).complete).toBe(true);
    expect(
      evaluateProjectSpecCoverage({
        ...input,
        chatViewsEnabled: true,
        draft: { ...draft, views: [{ ...parsedView, binding: null }] },
      }).complete,
    ).toBe(false);
    expect(() =>
      parseDraft(
        {
          ...chat,
          views: [
            {
              ...first,
              binding: { ...original.binding, attachment: first.binding.attachment },
            },
          ],
        },
        "gallery-and-collect",
      ),
    ).toThrow();
  });

  it("unifie lead_capture et data_collection en une seule obligation, diagnostic et preuve", () => {
    const mode = "gallery-only";
    const draft = parseDraft(
      a2dmDraft({ galleryBinding: true, sessionsView: false, collectModel: true }),
      mode,
    );
    const framing = framingFor(
      ["website", "assistant", "public_chat", "lead_capture", "data_collection"],
      mode,
    );
    (framing.framing as { resourceIntents: unknown }).resourceIntents =
      framing.framing.resourceIntents.filter((intent) => intent.kind === "model");
    expect(framing.brief.requestedCapabilities).toEqual([
      "website",
      "assistant",
      "public_chat",
      "lead_capture",
      "data_collection",
    ]);
    const coverage = evaluateProjectSpecCoverage({
      framing,
      draft,
      aliasToKey: new Map(),
      manifest: manifest(mode),
    });
    const collections = coverage.capabilities.filter(
      (entry) => entry.capability === "data_collection",
    );
    expect(collections).toEqual([{ capability: "data_collection", covered: true, reason: null }]);
    expect(coverage.capabilities.filter((entry) => entry.capability === "lead_capture")).toEqual(
      [],
    );
    expect(
      coverage.evidence.filter((entry) => entry.capability === "data_collection"),
    ).toHaveLength(1);
    expect(coverage.complete).toBe(true);
    // Collecte conversationnelle sans modelForm : aucune exigence de formulaire.
    expect(coverage.blocking.filter((gap) => gap.path.includes("/capabilities/"))).toEqual([]);

    // Un formulaire visuel explicitement demandé exige modelForm une seule fois.
    framing.framing.criteria.requiredCapabilities.push("modelForm");
    const blocked = evaluateProjectSpecCoverage({
      framing,
      draft,
      aliasToKey: new Map(),
      manifest: manifest(mode),
    });
    expect(blocked.capabilities.filter((entry) => entry.capability === "data_collection")).toEqual([
      { capability: "data_collection", covered: false, reason: "template_form_missing" },
    ]);
    expect(
      blocked.blocking.filter((gap) => gap.path === "/coverage/capabilities/data_collection"),
    ).toHaveLength(1);
    expect(blocked.blocking.filter((gap) => gap.path.includes("lead_capture"))).toEqual([]);
  });

  it("les paramètres absents conservent les défauts du manifeste pendant l'assemblage", () => {
    const m = manifest("gallery-and-collect");
    expect(m.params.find((param) => param.key === "title")?.default).toBe("A2DM Formation");
  });
});

describe("P0 — exigences communes au catalogue et à la composition", () => {
  it("filtre les rendus au cadrage et conserve le rendu natif pour un assistant sur fiches", () => {
    const framing = framingFor(["assistant", "business_models", "data_collection"]);
    framing.framing.criteria.requiredContracts = [];
    expect(renderingPolicy(framing, null).issues).toEqual([]);
    const entry = {
      technical: { capabilities: ["messages"], contracts: [] },
      diagnostics: [],
      compatibility: "compatible",
      selectable: true,
    } as unknown as ProjectTemplateCatalogEntry;
    expect(qualifyRenderings([entry], framing)[0]).toBe(entry);
    framing.framing.criteria.requiredCapabilities.push("modelForm");
    expect(renderingPolicy(framing, null).issues).toContain("template_form_missing");
    expect(qualifyRenderings([entry], framing)[0]).toMatchObject({
      compatibility: "incompatible",
      selectable: false,
    });
    expect(renderingPolicy(framingFor(["website"]), null).issues).toContain(
      "website_template_required",
    );
    expect(
      renderingPolicy(
        framingFor(["assistant", "business_views"]),
        { capabilities: ["messages"], contracts: [] },
        true,
      ).issues,
    ).toContain("bound_business_view_missing");
  });
  it("réévalue uniquement une ancienne collecte isolée sur les fiches du bundle enregistré", () => {
    const framing = framingFor(
      ["website", "assistant", "lead_capture", "data_collection"],
      "gallery-only",
    );
    const policy = renderingPolicy(framing, {
      capabilities: ["messages", "data"],
      contracts: [{ provider: "fiche_model" }],
    });
    const refs = ["demandes", "catalogue", "profil"];
    const caps = ["lead_capture", "data_collection"];
    const saved = {
      status: "blocked",
      specValid: true,
      revision: { current: true },
      bundle: {
        spec: {
          project: {
            channels: { page: { enabled: true } },
            registration: { kind: "explicit", profileModelRef: "profil" },
            config: {
              mission: "hybrid",
              collectionMode: "ai",
              fiches: refs.map((key) => ({ key, sourceModelRef: key, fields: [{ name: "nom" }] })),
            },
          },
          dependencies: {
            models: refs.map((ref) => ({ ref, definition: { key: ref, label: ref } })),
          },
        },
      },
      coverage: {
        complete: false,
        mandatoryContracts: [{ key: "gallery", bound: true }],
        decisions: [],
        capabilities: caps.map((capability) => ({
          capability,
          covered: false,
          reason: "template_form_missing",
        })),
        blocking: caps.map((capability) => ({
          code: "capability_not_covered",
          path: `/coverage/capabilities/${capability}`,
          blocking: true,
        })),
      },
    } as unknown as ProjectSpecGenerationResult;
    const select = (key: string) => selectCollectionTarget(saved, framing, policy, key);
    expect(select("profil")).toBeNull();
    expect(select("inconnu")).toBeNull();
    const next = select("demandes");
    expect(next?.coverage.complete).toBe(true);
    expect(next?.bundle.spec.project.config.fiches.map((f) => f.key)).toEqual(["demandes"]);
    expect(saved.bundle?.spec.project.config.fiches).toHaveLength(3);
    expect(saved.coverage.complete).toBe(false);
    expect(
      selectCollectionTarget(
        {
          ...saved,
          coverage: {
            ...saved.coverage,
            blocking: [
              ...saved.coverage.blocking,
              {
                code: "decision_profile_contradiction",
                path: "/coverage/decisions/profile",
                blocking: true,
              },
            ],
          },
        },
        framing,
        policy,
        "demandes",
      ),
    ).toBeNull();
    framing.framing.criteria.requiredCapabilities.push("modelForm");
    expect(
      selectCollectionTarget(
        saved,
        framing,
        renderingPolicy(framing, { capabilities: ["messages", "data"], contracts: [] }),
        "demandes",
      ),
    ).toBeNull();
  });
});

describe("L4 · parité des vérifications de rendu", () => {
  it.each(["lead_capture", "data_collection"])(
    "conserve le même destinataire canonique pour %s",
    (cap) => {
      const mode = "gallery-and-collect";
      const draft = parseDraft(
        a2dmDraft({ galleryBinding: true, sessionsView: true, collectModel: true }),
        mode,
      );
      const result = evaluateProjectSpecCoverage({
        draft,
        framing: framingFor(["website", cap]),
        manifest: manifest(mode),
        aliasToKey: new Map(),
      });
      expect(result.capabilities).toContainEqual({
        capability: "data_collection",
        covered: true,
        reason: null,
      });
      expect(
        result.evidence?.find((e) => e.capability === "data_collection")?.resourceRefs,
      ).toEqual(["demandes"]);
    },
  );
  it("un contrat visuel demandé exclut le natif une seule fois sans régénération payante", () => {
    const draft = parseDraft(
      a2dmDraft({ galleryBinding: true, sessionsView: true, collectModel: true }),
      "gallery-and-collect",
    );
    const result = evaluateProjectSpecCoverage({
      draft,
      framing: framingFor(["assistant", "registered_users"]),
      manifest: null,
      aliasToKey: new Map(),
    });
    const issues = result.blocking.filter((g) => g.path === "/coverage/rendering");
    expect(issues.map((g) => g.code)).toEqual(["native_criteria_missing"]);
    expect(issues.every((g) => coverageGapCategory(g, result) === "template")).toBe(true);
    expect(result.capabilities.find((c) => c.capability === "registered_users")?.covered).toBe(
      false,
    );
  });
});
