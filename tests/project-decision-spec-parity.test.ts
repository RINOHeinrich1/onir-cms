import { describe, expect, it } from "vitest";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";
import type { ProjectSpec } from "@/domain/project-bundle/contracts";
import type { ProjectDecision } from "@/domain/project-bundle/creation-decisions";
import { decisionSpecMismatches } from "@/domain/project-bundle/decision-spec-parity";
import { coverageGapCategory } from "@/domain/project-bundle/spec-coverage";

function spec(input: {
  page?: string;
  widget?: string;
  registration?: Partial<ProjectSpec["project"]["registration"]>;
  models?: { ref: string; key?: string; ownershipPolicy: "shared" | "owner" | "legacy_unknown" }[];
}): ProjectSpec {
  return {
    project: {
      channels: {
        page: { identificationMode: input.page ?? "anonymous" },
        widget: { identificationMode: input.widget ?? "anonymous" },
      },
      registration: {
        kind: "explicit",
        approvalRequired: true,
        twoFactorRequired: true,
        profileModelRef: "profil",
        ...(input.registration ?? {}),
      },
    },
    dependencies: {
      models: (
        input.models ?? [
          { ref: "demandes", ownershipPolicy: "owner" },
          { ref: "profil", ownershipPolicy: "shared" },
        ]
      ).map((model) => ({
        ref: model.ref,
        definition: { key: model.key ?? model.ref },
        ownershipPolicy: model.ownershipPolicy,
      })),
    },
  } as unknown as ProjectSpec;
}

function framing(
  decisions: ProjectDecision[],
  intents = [
    { ref: "demandes", kind: "model" as const, label: "Demandes" },
    { ref: "profil", kind: "model" as const, label: "Profil" },
  ],
): ProjectFramingResult {
  return {
    version: 1,
    status: "ready",
    brief: {
      briefVersion: 1,
      name: "Parité",
      objective: "Vérifier la parité",
      audience: "Équipe",
      orientation: "website",
      requestedCapabilities: ["website"],
      existingResourceRefs: [],
    },
    framing: {
      orientations: ["website"],
      intentions: ["Vérifier"],
      assumptions: [],
      openQuestions: [],
      unsupportedPromises: [],
      feasibility: "supported",
      criteria: {
        surface: "page",
        identificationMode: "registered",
        requiredCapabilities: [],
        requiredContracts: [],
      },
      resourceIntents: intents,
      decisions,
    },
    recommendations: [],
    inventorySummary: { templates: 0, models: 0, businessViews: 0, truncated: false },
    ai: null as unknown as ProjectFramingResult["ai"],
    revision: null as unknown as ProjectFramingResult["revision"],
    changes: [],
    acceptedDeferred: [],
    replayed: false,
  } as unknown as ProjectFramingResult;
}

const validDecisions: ProjectDecision[] = [
  { kind: "set_identification_mode", surface: "page", identificationMode: "registered" },
  { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: true },
  { kind: "set_profile_model", modelRef: "profil" },
  { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "owner" },
  { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
];

describe("T1 — parité décisions et ProjectSpec assemblé", () => {
  it("aucun écart pour un bundle conforme registered + owner + profil shared", () => {
    expect(decisionSpecMismatches(spec({ page: "registered" }), framing(validDecisions))).toEqual(
      [],
    );
  });

  it("détecte l'identification, l'inscription, le profil et la propriété divergents", () => {
    const identification = decisionSpecMismatches(
      spec({ page: "anonymous" }),
      framing(validDecisions),
    );
    expect(identification.map((entry) => entry.code)).toContain(
      "decision_spec_identification_mismatch",
    );
    expect(
      identification.find((entry) => entry.code === "decision_spec_identification_mismatch")?.path,
    ).toBe("/project/channels/page/identificationMode");

    const registration = decisionSpecMismatches(
      spec({ page: "registered", registration: { approvalRequired: false } }),
      framing(validDecisions),
    );
    expect(registration.map((entry) => entry.code)).toContain(
      "decision_spec_registration_mismatch",
    );

    const profile = decisionSpecMismatches(
      spec({ page: "registered", registration: { profileModelRef: "autre" } }),
      framing(validDecisions),
    );
    expect(profile.map((entry) => entry.code)).toContain("decision_spec_profile_mismatch");

    const ownership = decisionSpecMismatches(
      spec({
        page: "registered",
        models: [
          { ref: "demandes", ownershipPolicy: "shared" },
          { ref: "profil", ownershipPolicy: "shared" },
        ],
      }),
      framing(validDecisions),
    );
    expect(ownership.map((entry) => entry.code)).toContain("decision_spec_ownership_mismatch");
  });

  it("refuse un profil non partagé et une inscription supprimée sur un besoin protégé", () => {
    const notShared = decisionSpecMismatches(
      spec({
        page: "registered",
        models: [
          { ref: "demandes", ownershipPolicy: "owner" },
          { ref: "profil", ownershipPolicy: "owner" },
        ],
      }),
      framing(validDecisions),
    );
    expect(notShared.map((entry) => entry.code)).toContain("decision_spec_profile_not_shared");

    const withoutRegistrationDecision = framing(
      validDecisions.filter((decision) => decision.kind !== "set_registration_policy"),
    );
    const removed = decisionSpecMismatches(
      spec({ page: "registered" }),
      withoutRegistrationDecision,
    );
    expect(removed.map((entry) => entry.code)).toContain("decision_spec_registration_mismatch");
  });

  it("ne produit aucun faux écart pour une ancienne révision sans décision d'identification", () => {
    const legacy = framing(
      [
        { kind: "set_model_ownership", modelRef: "demandes", ownershipPolicy: "shared" },
        { kind: "set_model_ownership", modelRef: "profil", ownershipPolicy: "shared" },
      ],
      [
        { ref: "demandes", kind: "model", label: "Demandes" },
        { ref: "profil", kind: "model", label: "Profil" },
      ],
    );
    legacy.framing.criteria.identificationMode = "anonymous";
    const legacySpec = spec({
      page: "anonymous",
      registration: { approvalRequired: false, twoFactorRequired: false, profileModelRef: null },
      models: [
        { ref: "demandes", ownershipPolicy: "shared" },
        { ref: "profil", ownershipPolicy: "shared" },
      ],
    });
    expect(decisionSpecMismatches(legacySpec, legacy)).toEqual([]);
  });

  it("les chemins restent publics et les écarts bloquent en catégorie resolution", () => {
    const mismatches = decisionSpecMismatches(spec({ page: "anonymous" }), framing(validDecisions));
    for (const mismatch of mismatches) {
      expect(mismatch.path).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
      expect(mismatch.path).not.toContain("res_model_");
      expect(coverageGapCategory(mismatch, { capabilities: [] })).toBe("resolution");
    }
  });
});
