import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ProjectCreationFlowPatch } from "@/application/ports/project-creation-flow-store";
import type { CreateProjectCreationRevisionInput } from "@/application/ports/project-creation-revision-store";
import {
  composeProjectCreation,
  getProjectCreation,
  type ProjectCreationOrchestratorDependencies,
  selectProjectCreation,
} from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { TEMPLATE_CAPABILITIES } from "@/domain/entities/visual-template";
import {
  PROJECT_BRIEF_CAPABILITIES,
  parseProjectFramingOutput,
} from "@/domain/project-bundle/brief-framing";
import {
  adaptCreationCapabilities,
  CREATION_TEMPLATE_CAPABILITIES,
  needsCapabilityReview,
  VISUAL_NOTE,
} from "@/domain/project-bundle/creation-capabilities";
import { importedRow } from "./helpers/project-template-catalog";

const inventory = {
  resourceRefs: [],
  contracts: [],
  params: [{ key: "product_image", type: "image" as const }],
  templates: [],
};
function site(caps: string[], technical: string[] = []) {
  return {
    brief: {
      briefVersion: 1,
      name: "Nutrition",
      objective: "Présenter les saveurs",
      audience: "Clients",
      orientation: "website",
      requestedCapabilities: caps,
      existingResourceRefs: [],
    },
    framing: {
      orientations: ["website"],
      intentions: ["Présenter les produits et leur photo"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "anonymous",
        requiredCapabilities: technical,
        requiredContracts: [],
      },
      resourceIntents: [],
      decisions: [],
    },
  };
}
function parse(data: unknown) {
  const result = parseProjectFramingOutput(data, inventory);
  if (!result.ok) throw Error(JSON.stringify(result.errors));
  return result.value;
}
describe("Création IA — besoins métier, images et fonctionnalités différées", () => {
  it("sépare les choix de création et le protocole de template", () => {
    for (const key of ["media", "webhooks", "notifications"])
      expect(PROJECT_BRIEF_CAPABILITIES).not.toContain(key);
    expect(CREATION_TEMPLATE_CAPABILITIES).not.toContain("media");
    expect(TEMPLATE_CAPABILITIES).toContain("media");
    expect(
      importedRow(
        "nutri-test",
        {},
        {
          capabilities: ["messages", "theme"],
          data: undefined,
          params: [{ key: "product_image", type: "image", label: "Photo", default: "" }],
        },
      ).manifest,
    ).toMatchObject({ capabilities: ["messages", "theme"] });
  });
  it("régression produits — conserve le paiement différé, la présentation et les vrais paramètres", () => {
    const input = site(["website", "media"], ["theme", "media"]);
    const payment = { requested: "Paiement", reason: "Intégration externe" };
    const data = {
      brief: input.brief,
      framing: {
        ...input.framing,
        feasibility: "partial",
        unsupportedPromises: [payment],
        criteria: { ...input.framing.criteria, requiredParams: inventory.params },
      },
    };
    const before = structuredClone(data);
    const result = parse(data);
    expect(data).toEqual(before);
    expect(result.brief.requestedCapabilities).toEqual(["website"]);
    expect(result.framing).toMatchObject({
      assumptions: [VISUAL_NOTE],
      intentions: data.framing.intentions,
      feasibility: "partial",
      unsupportedPromises: [payment],
      criteria: { requiredCapabilities: ["theme"], requiredParams: inventory.params },
    });
    expect(needsCapabilityReview(result)).toBe(false);
    expect(adaptCreationCapabilities(result)).toBe(result);
  });
  it("ne crée aucune fiche pour un logo et ne filtre pas sur les mots de la demande", () => {
    const input = site(["website"]);
    input.brief.objective = "Aza mandefa notifications, pas de webhooks, media.";
    expect(parse(input).framing).toMatchObject({
      assumptions: [],
      resourceIntents: [],
      unsupportedPromises: [],
      feasibility: "supported",
    });
    expect(parse(site(["website"], ["media"])).framing.criteria.requiredCapabilities).toEqual([]);
  });
  it("préserve les obligations de contrat, les références et la propriété des fiches", () => {
    const original = parse(site(["website", "business_models"], ["data"]));
    const old = {
      brief: {
        ...original.brief,
        requestedCapabilities: ["website", "media", "business_models"],
        existingResourceRefs: ["opaque"],
      },
      framing: {
        ...original.framing,
        decisions: [
          {
            kind: "set_model_ownership" as const,
            modelRef: "products",
            ownershipPolicy: "owner" as const,
          },
        ],
        criteria: {
          ...original.framing.criteria,
          requiredContracts: [{ key: "products", version: 1, provider: "fiche_model" as const }],
        },
      },
    };
    const result = adaptCreationCapabilities(old);
    expect(result?.brief).toEqual({
      ...old.brief,
      requestedCapabilities: ["website", "business_models"],
    });
    expect(result?.framing).toEqual({ ...old.framing, assumptions: [VISUAL_NOTE] });
  });
  it("porte les deux fonctions différées à la confirmation au lieu de les déclarer couvertes", () => {
    const result = parse(site(["website", "webhooks", "notifications"]));
    expect(result.brief.requestedCapabilities).toEqual(["website"]);
    expect(result.framing.feasibility).toBe("partial");
    expect(result.framing.unsupportedPromises.map((p) => p.requested)).toEqual([
      "Envoi à un service externe (webhook)",
      "Notifications automatiques",
    ]);
    expect(parse(site(["notifications"])).framing.feasibility).toBe("unsupported");
  });
  it("préserve les refus et ne tronque aucune limite existante", () => {
    const orig = parse(site(["website"]));
    const old = {
      ...orig,
      brief: { ...orig.brief, requestedCapabilities: ["website", "notifications"] },
    };
    expect(
      adaptCreationCapabilities({ ...old, framing: { ...old.framing, feasibility: "unsupported" } })
        ?.framing.feasibility,
    ).toBe("unsupported");
    expect(
      adaptCreationCapabilities({
        ...old,
        framing: {
          ...old.framing,
          unsupportedPromises: Array.from({ length: 8 }, (_, i) => ({
            requested: String(i),
            reason: "x",
          })),
        },
      }),
    ).toBeNull();
  });
  it.each([[["invented"]], [["media", "media"]], [["website", "media", "bad"]]])(
    "refuse les codes non autorisés ou répétés (%s)",
    (codes) => {
      expect(parseProjectFramingOutput(site(codes), inventory).ok).toBe(false);
    },
  );
});

it("ancien parcours bloqué en composition — reprise explicite, sans appel IA ni confirmation héritée", async () => {
  const actor = {
    organizationId: randomUUID(),
    id: randomUUID(),
    isSuperAdmin: false,
    role: "admin" as const,
  };
  const flowId = randomUUID();
  const payment = { requested: "Paiement", reason: "Intégration externe" };
  const old = site(["website", "media"], ["media", "theme"]);
  let current: Record<string, unknown> = {
    ...old,
    id: randomUUID(),
    sessionId: flowId,
    revisionNumber: 1,
    canonicalDigest: "before",
    status: "confirmed",
    request: "Site nutrition",
    framing: { ...old.framing, feasibility: "partial", unsupportedPromises: [payment] },
    provenance: { origin: "framing" },
    deferredAccepted: [payment],
  };
  const stateToken = randomUUID();
  const flow = {
    id: flowId,
    revisionId: current.id,
    revisionNumber: 1,
    revisionDigest: "before",
    stateToken,
    projectId: null,
    status: "composed",
    generationHash: "old",
    rendering: "template",
    selectedTemplate: { publisherId: "onirtech", key: "nutri-test", version: "1.0.0" },
  };
  const createRevision = vi.fn(async (input: CreateProjectCreationRevisionInput) => {
    current = {
      ...input,
      id: randomUUID(),
      status: "proposed",
      revisionNumber: 2,
      deferredAccepted: [],
    };
    return { kind: "created", revision: current };
  });
  const listVisibleVersions = async () => [
    importedRow("nutri-test", {}, { capabilities: ["messages", "theme"], data: undefined }),
  ];
  const deps = {
    flows: {
      get: async () => flow,
      update: async (
        _org: string,
        _user: string,
        _id: string,
        _token: string,
        patch: ProjectCreationFlowPatch,
      ) => Object.assign(flow, patch, { stateToken: randomUUID() }),
    },
    framing: {
      inventory: { templates: { listVisibleVersions, listKnownRevisions: async () => [] } },
      revisions: {
        getCurrent: async () => current,
        getById: async () => current,
        getConfirmedCurrent: async () => current,
        createRevision,
      },
    },
    generation: {
      store: {
        find: async () => ({
          status: "blocked",
          coverage: {
            blocking: [{ code: "capability_not_covered", path: "/coverage/capabilities/media" }],
          },
        }),
      },
    },
  } as unknown as ProjectCreationOrchestratorDependencies;
  const input = { expectedState: stateToken, expectedRevision: 1, reviewCapabilities: true };
  const read = await getProjectCreation(deps, actor, flowId, randomUUID());
  expect(read.revision?.reviewCapabilities).toBe(true);
  expect(createRevision).not.toHaveBeenCalled();
  await expect(
    composeProjectCreation(deps, actor, flowId, {
      expectedState: stateToken,
      revisionId: flow.revisionId,
      rendering: { mode: "template", ...flow.selectedTemplate },
    }),
  ).rejects.toThrow("Actualisez");
  await expect(
    selectProjectCreation(deps, actor, flowId, { ...input, brief: {} }),
  ).rejects.toThrow();
  await expect(
    selectProjectCreation(deps, actor, flowId, { ...input, expectedRevision: 2 }),
  ).rejects.toThrow();
  expect(createRevision).not.toHaveBeenCalled();
  const next = await selectProjectCreation(deps, actor, flowId, input);
  expect(createRevision).toHaveBeenCalledTimes(1);
  expect(next).toMatchObject({
    status: "revision_ready",
    revision: {
      status: "proposed",
      number: 2,
      acceptedDeferred: [],
      brief: { requestedCapabilities: ["website"] },
      framing: { unsupportedPromises: [payment] },
      reviewCapabilities: false,
    },
    composition: null,
    plan: null,
    project: null,
  });
  expect(next.revision?.changes.some((c) => c.previouslyConfirmed)).toBe(true);
  expect(next.revision?.templateOptions[0]?.selectable).toBe(true);
  expect(flow).toMatchObject({
    choices: [],
    generationHash: null,
    rendering: null,
    selectedTemplate: null,
    planHash: null,
    planBasisHash: null,
  });
  await expect(selectProjectCreation(deps, actor, flowId, input)).rejects.toThrow("modifié");
  expect(createRevision).toHaveBeenCalledTimes(1);
});

it("L3 — une transmission exige la collecte et une décision shared explicite", () => {
  const proposal = site(["website", "data_collection"]);
  const f = {
    ...proposal.framing,
    transferModelRef: "demandes",
    resourceIntents: [{ kind: "model", ref: "demandes", label: "Demandes" }],
    decisions: [{ kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" }],
  };
  expect(parseProjectFramingOutput({ ...proposal, framing: f }, inventory).ok).toBe(true);
  for (const changes of [
    { transferModelRef: "inconnu" },
    { decisions: [] },
    { decisions: [{ ...f.decisions[0], ownershipPolicy: "owner" }] },
  ])
    expect(
      parseProjectFramingOutput({ ...proposal, framing: { ...f, ...changes } }, inventory).ok,
    ).toBe(false);
});
