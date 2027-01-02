import { describe, expect, it } from "vitest";
import type {
  ProjectDecision,
  ProjectResourceIntent,
} from "@/domain/project-bundle/creation-decisions";
import {
  type CreationFramingInput,
  computeCreationReadiness,
} from "@/domain/project-bundle/creation-requirements";

const intents: ProjectResourceIntent[] = [
  { ref: "demandes", kind: "model", label: "Demandes" },
  { ref: "profil", kind: "model", label: "Profil" },
];

function input(
  decisions: ProjectDecision[],
  options: {
    feasibility?: "supported" | "partial" | "unsupported";
    unsupportedPromises?: { requested: string; reason: string }[];
    openQuestions?: CreationFramingInput["framing"]["openQuestions"];
    resourceIntents?: ProjectResourceIntent[];
    acceptedDeferred?: { requested: string; reason: string }[];
    confirmed?: boolean;
  } = {},
): CreationFramingInput {
  return {
    brief: {
      briefVersion: 1,
      name: "Readiness",
      objective: "Vérifier la complétude",
      audience: "Équipe",
      orientation: "assistant",
      requestedCapabilities: ["assistant"],
      existingResourceRefs: [],
    },
    framing: {
      orientations: ["assistant"],
      intentions: ["Vérifier"],
      assumptions: [],
      openQuestions: options.openQuestions ?? [],
      unsupportedPromises: options.unsupportedPromises ?? [],
      feasibility: options.feasibility ?? "supported",
      criteria: {
        surface: "page",
        identificationMode: "anonymous",
        requiredCapabilities: [],
        requiredContracts: [],
      },
      resourceIntents: options.resourceIntents ?? intents,
      decisions,
    },
    acceptedDeferred: options.acceptedDeferred ?? [],
    revision: { status: options.confirmed ? "confirmed" : "proposed" },
  };
}

const identification = (mode: "anonymous" | "registered" = "anonymous"): ProjectDecision => ({
  kind: "set_identification_mode",
  surface: "page",
  identificationMode: mode,
});
const ownership = (modelRef: string, policy: "shared" | "owner" = "shared"): ProjectDecision => ({
  kind: "set_model_ownership",
  modelRef,
  ownershipPolicy: policy,
});

describe("T2 — complétude serveur et readiness", () => {
  it("révision vide : need information, identification et ownership manquants, next unique", () => {
    const framing = input([], { resourceIntents: [intents[0]!] });
    const readiness = computeCreationReadiness(framing, [intents[0]!]);
    expect(readiness.status).toBe("needs_information");
    expect(readiness.canConfirm).toBe(false);
    expect(readiness.canPrepare).toBe(false);
    expect(readiness.missing.map((gap) => gap.code)).toEqual(
      expect.arrayContaining(["requirement.identification", "requirement.ownership"]),
    );
    expect(readiness.next).not.toBeNull();
    const again = computeCreationReadiness(framing, [intents[0]!]);
    expect(again.next).toEqual(readiness.next);
    expect(readiness.next?.code).toBe("requirement.identification");
    expect(readiness.actions.length).toBeGreaterThan(0);
  });

  it("owner + page anonyme : contradiction immédiate et confirmation impossible", () => {
    const readiness = computeCreationReadiness(
      input([identification("anonymous"), ownership("demandes", "owner"), ownership("profil")]),
    );
    expect(readiness.status).toBe("contradiction");
    expect(readiness.canConfirm).toBe(false);
    expect(readiness.contradictions.map((gap) => gap.code)).toContain(
      "decision.owner_requires_registered_page",
    );
    expect(readiness.next?.code).toBe("decision.owner_requires_registered_page");
  });

  it("owner + registered + registration + profil partagé : prêt à confirmer", () => {
    const readiness = computeCreationReadiness(
      input([
        identification("registered"),
        ownership("demandes", "owner"),
        ownership("profil", "shared"),
        { kind: "set_registration_policy", approvalRequired: true, twoFactorRequired: true },
        { kind: "set_profile_model", modelRef: "profil" },
      ]),
    );
    expect(readiness.contradictions).toEqual([]);
    expect(readiness.missing).toEqual([]);
    expect(readiness.canConfirm).toBe(true);
    expect(readiness.canPrepare).toBe(false);
    expect(readiness.status).toBe("ready_to_confirm");
    expect(readiness.next).toBeNull();
  });

  it("feasibility partial : acceptation différée requise avant confirmation", () => {
    const deferred = { requested: "Paiement", reason: "Hors périmètre" };
    const pending = computeCreationReadiness(
      input([identification()], {
        feasibility: "partial",
        unsupportedPromises: [deferred],
        resourceIntents: [],
      }),
      [],
    );
    expect(pending.requiresDeferredAcceptance).toBe(true);
    expect(pending.canConfirm).toBe(false);
    expect(pending.missing.map((gap) => gap.code)).toContain("requirement.deferred_acceptance");
    const accepted = computeCreationReadiness(
      input([identification()], {
        feasibility: "partial",
        unsupportedPromises: [deferred],
        acceptedDeferred: [deferred],
        resourceIntents: [],
      }),
      [],
    );
    expect(accepted.requiresDeferredAcceptance).toBe(true);
    expect(accepted.canConfirm).toBe(true);
    expect(accepted.status).toBe("ready_to_confirm");
  });

  it("personnalisations optionnelles absentes : non bloquantes mais listées", () => {
    const readiness = computeCreationReadiness(
      input([identification()], { resourceIntents: [] }),
      [],
    );
    expect(readiness.canConfirm).toBe(true);
    expect(readiness.status).toBe("ready_to_confirm");
    expect(readiness.optional.length).toBeGreaterThan(0);
    expect(readiness.missing).toEqual([]);
  });

  it("canPrepare exige une révision confirmée et une question ouverte bloque", () => {
    const confirmed = computeCreationReadiness(
      input([identification()], { resourceIntents: [], confirmed: true }),
      [],
    );
    expect(confirmed.canConfirm).toBe(true);
    expect(confirmed.canPrepare).toBe(true);
    expect(confirmed.status).toBe("ready_to_prepare");

    const withQuestion = computeCreationReadiness(
      input([identification()], {
        resourceIntents: [],
        openQuestions: [
          { id: "q1", question: "Quelle couleur ?", affects: "project", why: "Présentation" },
        ],
      }),
      [],
    );
    expect(withQuestion.openQuestions).toBe(1);
    expect(withQuestion.canConfirm).toBe(false);
    expect(withQuestion.next?.code).toBe("requirement.questions");
  });

  it("une contradiction précède toujours la question dans next (une seule cible)", () => {
    const readiness = computeCreationReadiness(
      input([identification("anonymous"), ownership("demandes", "owner")], {
        openQuestions: [{ id: "q1", question: "Question ?", affects: "project", why: "Précision" }],
      }),
      [intents[0]!],
    );
    expect(readiness.next?.code).toBe("decision.owner_requires_registered_page");
  });

  it("feasibility unsupported : bloqué sans confirmation ni préparation", () => {
    const readiness = computeCreationReadiness(
      input([identification()], {
        feasibility: "unsupported",
        unsupportedPromises: [{ requested: "Blockchain", reason: "Hors socle" }],
        resourceIntents: [],
      }),
      [],
    );
    expect(readiness.status).toBe("blocked");
    expect(readiness.canConfirm).toBe(false);
    expect(readiness.canPrepare).toBe(false);
  });
});
