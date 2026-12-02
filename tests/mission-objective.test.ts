import { describe, expect, it } from "vitest";
import { validateMissionDecomposition } from "@/application/use-cases/visual-templates/agent-poc/mission-objective";

function objective(key: string, dependencies: string[] = []) {
  return {
    key,
    title: `Objectif ${key}`,
    goal: "Un résultat observable.",
    acceptanceCriteria: ["Le résultat est observable."],
    evidence: [{ kind: "state", description: "Hash de révision." }],
    dependencies,
    constraints: [],
  };
}

function decomposition(objectives: unknown[]) {
  return { schemaVersion: 1, reason: "Décomposition.", objectives };
}

describe("contrat des objectifs de mission", () => {
  it("accepte une décomposition structurellement valide sans juger le sens", () => {
    const result = validateMissionDecomposition(decomposition([objective("objectif-vague", [])]));
    expect(result.ok).toBe(true);
  });

  it("refuse une clé dupliquée", () => {
    const result = validateMissionDecomposition(
      decomposition([objective("meme-cle"), objective("meme-cle")]),
    );
    expect(result.ok).toBe(false);
  });

  it("refuse un cycle de dépendances", () => {
    const result = validateMissionDecomposition(
      decomposition([objective("a", ["b"]), objective("b", ["a"])]),
    );
    expect(result.ok).toBe(false);
  });

  it("refuse un objectif sans preuve", () => {
    const withoutEvidence = { ...objective("sans-preuve"), evidence: [] };
    const result = validateMissionDecomposition(decomposition([withoutEvidence]));
    expect(result.ok).toBe(false);
  });

  it("refuse une preuve de type inconnu", () => {
    const invalid = {
      ...objective("preuve-invalide"),
      evidence: [{ kind: "magic", description: "x" }],
    };
    const result = validateMissionDecomposition(decomposition([invalid]));
    expect(result.ok).toBe(false);
  });

  it("accepte une dépendance vers un objectif existant", () => {
    const result = validateMissionDecomposition(
      decomposition([objective("nouvel-objectif", ["ancien-objectif"])]),
      ["ancien-objectif"],
    );
    expect(result.ok).toBe(true);
  });
});

import {
  appendUserClarification,
  createMissionProgress,
  setMissionObjectiveStatus,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";

describe("précision utilisateur", () => {
  it("conserve la question et les options avec la réponse", () => {
    const goal = appendUserClarification(
      "Créer un sidebar.",
      "Quelle option choisir ?",
      [{ label: "Option 1" }, { label: "Option 2" }],
      "Option 2",
    );
    expect(goal).toContain("Créer un sidebar.");
    expect(goal).toContain("Quelle option choisir ?");
    expect(goal).toContain("- Option 2");
    expect(goal).toContain("Option 2");
  });
});

describe("progression de mission", () => {
  it("crée les objectifs en attente et exige une preuve pour satisfaire", () => {
    const validation = validateMissionDecomposition({
      schemaVersion: 1,
      reason: "raison",
      objectives: [
        {
          key: "objectif-a",
          title: "Objectif A",
          goal: "Résultat observable.",
          acceptanceCriteria: ["Critère."],
          evidence: [{ kind: "state", description: "Hash." }],
          dependencies: [],
          constraints: [],
        },
      ],
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    const progress = createMissionProgress("Mission", [], validation.value);
    expect(progress.objectives[0]?.status).toBe("pending");
    expect(() => setMissionObjectiveStatus(progress, "objectif-a", "satisfied")).toThrow();
    const next = setMissionObjectiveStatus(progress, "objectif-a", "satisfied", {
      revisionId: "rev-1",
      stateHash: "hash-1",
    });
    expect(next.objectives[0]?.status).toBe("satisfied");
  });
});

import {
  acceptMissionObjectiveWithGaps,
  reopenMissionObjective,
  validateMissionCheckpoint,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";

describe("preuves et checkpoints", () => {
  it("refuse un checkpoint sans preuve", () => {
    const validation = validateMissionDecomposition({
      schemaVersion: 1,
      reason: "raison",
      objectives: [
        {
          key: "objectif-preuve",
          title: "Objectif",
          goal: "Résultat.",
          acceptanceCriteria: ["Critère."],
          evidence: [{ kind: "state", description: "Hash." }],
          dependencies: [],
          constraints: [],
        },
      ],
    });
    if (!validation.ok) throw new Error("fixture invalide");
    const objectiveDefinition = validation.value.objectives[0];
    if (objectiveDefinition === undefined) throw new Error("fixture incomplète");
    const errors = validateMissionCheckpoint(
      {
        missionId: "m",
        objectiveKey: "objectif-preuve",
        revisionId: "rev",
        stateHash: "hash",
        evidence: [],
      },
      objectiveDefinition,
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it("exige un humain pour accepted_with_gaps et permet la réouverture", () => {
    const validation = validateMissionDecomposition({
      schemaVersion: 1,
      reason: "raison",
      objectives: [
        {
          key: "objectif-gap",
          title: "Objectif",
          goal: "Résultat.",
          acceptanceCriteria: ["Critère."],
          evidence: [{ kind: "manual", description: "Validation." }],
          dependencies: [],
          constraints: [],
        },
      ],
    });
    if (!validation.ok) throw new Error("fixture invalide");
    const progress = createMissionProgress("Mission", [], validation.value);
    expect(() => acceptMissionObjectiveWithGaps(progress, "objectif-gap", "", "")).toThrow();
    const accepted = acceptMissionObjectiveWithGaps(
      progress,
      "objectif-gap",
      "user",
      "Écart accepté.",
    );
    expect(accepted.objectives[0]?.status).toBe("accepted_with_gaps");
    const reopened = reopenMissionObjective(accepted, "objectif-gap", "Régression.");
    expect(reopened.objectives[0]?.status).toBe("pending");
  });
});

import { reopenAllMissionObjectives } from "@/application/use-cases/visual-templates/agent-poc/mission-objective";

describe("preuves attendues et invalidation", () => {
  it("ignore render dans le checkpoint et laisse la validation utilisateur", () => {
    const validation = validateMissionDecomposition({
      schemaVersion: 1,
      reason: "raison",
      objectives: [
        {
          key: "objectif-render",
          title: "Objectif",
          goal: "Rendu vérifié.",
          acceptanceCriteria: ["Rendu conforme."],
          evidence: [{ kind: "render", description: "Capture écran." }],
          dependencies: [],
          constraints: [],
        },
      ],
    });
    if (!validation.ok) throw new Error("fixture invalide");
    const definition = validation.value.objectives[0];
    if (definition === undefined) throw new Error("fixture incomplète");
    const errors = validateMissionCheckpoint(
      {
        missionId: "m",
        objectiveKey: "objectif-render",
        revisionId: "rev",
        stateHash: "hash",
        evidence: [{ kind: "state", description: "Hash." }],
      },
      definition,
    );
    expect(errors).toEqual([]);
  });

  it("diffère reference, user et manual vers la validation utilisateur", () => {
    const validation = validateMissionDecomposition({
      schemaVersion: 1,
      reason: "raison",
      objectives: [
        {
          key: "objectif-differe",
          title: "Objectif",
          goal: "Contenu vérifié.",
          acceptanceCriteria: ["Contenu conforme."],
          evidence: [
            { kind: "reference", description: "Référence." },
            { kind: "user", description: "Validation utilisateur." },
            { kind: "manual", description: "Validation manuelle." },
          ],
          dependencies: [],
          constraints: [],
        },
      ],
    });
    if (!validation.ok) throw new Error("fixture invalide");
    const definition = validation.value.objectives[0];
    if (definition === undefined) throw new Error("fixture incomplète");
    const errors = validateMissionCheckpoint(
      {
        missionId: "m",
        objectiveKey: "objectif-differe",
        revisionId: "rev",
        stateHash: "hash",
        evidence: [{ kind: "state", description: "Hash." }],
      },
      definition,
    );
    expect(errors).toEqual([]);
  });

  it("rouvre tous les objectifs après restauration", () => {
    const validation = validateMissionDecomposition({
      schemaVersion: 1,
      reason: "raison",
      objectives: [
        {
          key: "objectif-a",
          title: "A",
          goal: "Résultat A.",
          acceptanceCriteria: ["Critère."],
          evidence: [{ kind: "state", description: "Hash." }],
          dependencies: [],
          constraints: [],
        },
      ],
    });
    if (!validation.ok) throw new Error("fixture invalide");
    const progress = createMissionProgress("Mission", [], validation.value);
    const satisfied = setMissionObjectiveStatus(progress, "objectif-a", "satisfied", {
      revisionId: "rev",
      stateHash: "hash",
    });
    const reopened = reopenAllMissionObjectives(satisfied, "Révision restaurée.");
    expect(reopened.objectives[0]?.status).toBe("pending");
    expect(reopened.objectives[0]?.revisionId).toBeUndefined();
  });
});
