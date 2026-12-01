import { describe, expect, it } from "vitest";
import {
  buildMissionFailureReport,
  formatMissionFailureReport,
} from "@/application/use-cases/visual-templates/agent-poc/mission-failure-report";
import type {
  MissionObjective,
  MissionProgress,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";

const objective: MissionObjective = {
  key: "sidebar-left",
  title: "Déplacer le sidebar",
  goal: "Le sidebar est à gauche.",
  type: "mutation",
  acceptanceCriteria: ["Le sidebar est à gauche."],
  evidence: [{ kind: "state", description: "Position observée." }],
  dependencies: [],
  constraints: [],
};
const progress: MissionProgress = {
  goal: "Déplacer le sidebar",
  version: 1,
  activeObjectiveId: null,
  constraints: [],
  objectives: [
    {
      id: "state-1",
      key: "sidebar-left",
      status: "failed",
      attempts: 1,
      plans: 1,
      recoveries: 0,
      lastError: "Le diff des valeurs est vide.",
    },
  ],
};

describe("rapport d’échec", () => {
  it("conserve les erreurs et propose une action", () => {
    const report = buildMissionFailureReport({
      missionId: "m1",
      progress,
      objectives: [objective],
      reason: "Le diff des valeurs est vide.",
      status: "failed",
      trace: [],
    });
    expect(report.cause).toBe("no_op");
    expect(report.objectiveKey).toBe("sidebar-left");
    expect(report.rawErrors).toContain("Le diff des valeurs est vide.");
    expect(report.nextSteps.length).toBeGreaterThan(0);
    const text = formatMissionFailureReport(report);
    expect(text).toContain("Erreurs rencontrées");
    expect(text).toContain("Prochaines actions");
  });

  it("classe une dépendance et conserve la preuve attendue", () => {
    const report = buildMissionFailureReport({
      missionId: "m1",
      progress: {
        ...progress,
        objectives: progress.objectives.map((entry) => ({ ...entry, status: "blocked" as const })),
      },
      objectives: [objective],
      reason: "Objectif en attente mais dépendance non satisfaite.",
      status: "blocked",
      trace: [],
    });
    expect(report.cause).toBe("dependency");
    expect(report.evidence).toContain("state: Position observée.");
  });

  it("classe un budget épuisé avec une action de découpage", () => {
    const report = buildMissionFailureReport({
      missionId: "m1",
      progress,
      objectives: [objective],
      reason: "Budget d’itérations épuisé.",
      status: "failed",
      trace: [],
    });
    expect(report.cause).toBe("budget");
    expect(report.nextSteps.some((step) => step.includes("Découper"))).toBe(true);
  });

  it("classe un problème de lease", () => {
    const report = buildMissionFailureReport({
      missionId: "m1",
      progress,
      objectives: [objective],
      reason: "Lease de mission perdu.",
      status: "failed",
      trace: [],
    });
    expect(report.cause).toBe("lease");
    expect(report.retryable).toBe(true);
  });
});
