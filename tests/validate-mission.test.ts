import { describe, expect, it } from "vitest";
import {
  createMissionProgress,
  type MissionObjective,
  setMissionObjectiveStatus,
  validateMissionDecomposition,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";
import { validateMission } from "@/application/use-cases/visual-templates/agent-poc/validate-mission";
import { puzzleV2Editor, puzzleV2Params, puzzleV2Values } from "./fixtures/puzzle-v2-reference";

function objective(key: string): MissionObjective {
  return {
    key,
    title: key,
    goal: "Résultat observable.",
    acceptanceCriteria: ["Critère."],
    evidence: [{ kind: "state", description: "Hash." }],
    dependencies: [],
    constraints: [],
  };
}

function context(keys: string[]) {
  const definitions = keys.map(objective);
  const validation = validateMissionDecomposition({
    schemaVersion: 1,
    reason: "test",
    objectives: definitions,
  });
  if (!validation.ok) throw new Error("fixture invalide");
  return {
    missionId: "m",
    goal: "Mission",
    progress: createMissionProgress("Mission", [], validation.value),
    objectives: definitions,
    values: puzzleV2Values,
    editor: puzzleV2Editor,
    schema: puzzleV2Params,
    revisionId: "rev-final",
    stateHash: "hash-final",
  };
}

function satisfy(progress: ReturnType<typeof createMissionProgress>, key: string) {
  return setMissionObjectiveStatus(progress, key, "satisfied", {
    revisionId: `rev-${key}`,
    stateHash: `hash-${key}`,
    items: [{ kind: "state", description: "Hash." }],
  });
}

describe("validation globale de mission", () => {
  it("valide une mission dont tous les objectifs ont une preuve", () => {
    const ctx = context(["objectif-a"]);
    ctx.progress = satisfy(ctx.progress, "objectif-a");
    const report = validateMission(ctx);
    expect(report.status).toBe("validated");
    expect(report.corrections).toEqual([]);
  });

  it("ne valide pas un objectif en attente", () => {
    const report = validateMission(context(["objectif-a"]));
    expect(report.status).toBe("not_verified");
  });

  it("bloque une mission avec objectif bloqué et propose une correction", () => {
    const ctx = context(["objectif-a"]);
    ctx.progress = setMissionObjectiveStatus(ctx.progress, "objectif-a", "blocked");
    const report = validateMission(ctx);
    expect(report.status).toBe("blocked");
    expect(report.corrections.length).toBeGreaterThan(0);
  });

  it("échoue si les références globales sont invalides", () => {
    const ctx = context(["objectif-a"]);
    ctx.progress = satisfy(ctx.progress, "objectif-a");
    ctx.values = {
      ...puzzleV2Values,
      blocks: [
        {
          id: "bad",
          kind: "button",
          name: "bad",
          title: "Mauvais bouton",
          description: "",
          style_id: "",
          action_id: "missing",
        },
      ],
    };
    const report = validateMission(ctx);
    expect(report.status).toBe("failed");
    expect(
      report.corrections.some((correction) => correction.title === "Corriger les références"),
    ).toBe(true);
  });

  it("ne produit jamais validated en cas d’incohérence", () => {
    const ctx = context(["objectif-a"]);
    ctx.progress = satisfy(ctx.progress, "objectif-a");
    const report = validateMission({ ...ctx, inconsistent: true });
    expect(report.status).toBe("inconsistent");
  });
});
