import { describe, expect, it, vi } from "vitest";
import type { AgentLoopResult } from "@/application/use-cases/visual-templates/agent-poc/agent-loop";
import { emptyAgentMemory } from "@/application/use-cases/visual-templates/agent-poc/agent-memory";
import type { AgentObservation } from "@/application/use-cases/visual-templates/agent-poc/agent-observation";
import {
  createMissionProgress,
  type MissionObjective,
  validateMissionDecomposition,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";
import { runMission } from "@/application/use-cases/visual-templates/agent-poc/run-mission";

const observation: AgentObservation = {
  revision: 1,
  stateHash: "base",
  counts: { pages: 1, regions: 1, blocks: 1, placements: 0, actions: 0, styles: 0 },
  pages: [],
  blocks: [],
  placements: [],
  actions: [],
  styles: [],
  render: { revision: 1, text: "", header: "", main: "" },
};

function objectives(keys: string[]): MissionObjective[] {
  return keys.map((key) => ({
    key,
    title: key,
    goal: `Objectif ${key}`,
    acceptanceCriteria: ["Critère."],
    evidence: [{ kind: "state", description: "Hash." }],
    dependencies: [],
    constraints: [],
  }));
}

function success(): Extract<AgentLoopResult, { status: "success" }> {
  return {
    status: "success",
    values: {},
    observation,
    attempts: 1,
    lastAttempt: null,
  };
}

function blocked(): Extract<AgentLoopResult, { status: "failed" | "blocked" }> {
  return {
    status: "blocked",
    reason: "Bloqué.",
    values: {},
    observation,
    attempts: 1,
    lastAttempt: null,
  };
}

function context(keys: string[]) {
  const defs = objectives(keys);
  const validation = validateMissionDecomposition({
    schemaVersion: 1,
    reason: "test",
    objectives: defs,
  });
  if (!validation.ok) throw new Error("invalid fixture");
  return {
    missionId: "mission",
    goal: "Objectif global",
    constraints: [],
    values: {},
    observation,
    memory: emptyAgentMemory(),
    budget: {
      maxAttempts: 10,
      maxDurationMs: 600_000,
      attemptsUsed: 0,
      elapsedMs: 0,
      aiCallsUsed: 0,
    },
    progress: createMissionProgress("Objectif global", [], validation.value),
    objectives: defs,
  };
}

describe("boucle externe de mission", () => {
  it("exécute les objectifs et enregistre les checkpoints", async () => {
    const ctx = context(["objective-a", "objective-b"]);
    const checkpoints: string[] = [];
    const result = await runMission(ctx, {
      runObjective: async () => success(),
      checkpoint: async ({ objective }) => {
        checkpoints.push(objective.key);
        return {
          missionId: "mission",
          objectiveKey: objective.key,
          revisionId: `rev-${objective.key}`,
          stateHash: `hash-${objective.key}`,
          evidence: [{ kind: "state", description: "Hash." }],
        };
      },
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("completed");
    expect(checkpoints).toEqual(["objective-a", "objective-b"]);
    expect(result.progress.objectives.every((objective) => objective.status === "satisfied")).toBe(
      true,
    );
  });

  it("conserve le checkpoint A quand B est bloqué", async () => {
    const ctx = context(["objective-a", "objective-b"]);
    const result = await runMission(ctx, {
      runObjective: async ({ objective }) =>
        objective.key === "objective-a" ? success() : blocked(),
      checkpoint: async ({ objective }) => ({
        missionId: "mission",
        objectiveKey: objective.key,
        revisionId: `rev-${objective.key}`,
        stateHash: `hash-${objective.key}`,
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("blocked");
    expect(result.progress.objectives.find((o) => o.key === "objective-a")?.status).toBe(
      "satisfied",
    );
    expect(result.progress.objectives.find((o) => o.key === "objective-b")?.status).toBe("blocked");
  });

  it("s’arrête en attente humaine sans checkpoint", async () => {
    const ctx = context(["objective-a"]);
    const checkpoint = vi.fn();
    const result = await runMission(ctx, {
      runObjective: async () => ({
        status: "clarification",
        reason: "Précision requise",
        values: {},
        observation,
        attempts: 1,
        lastAttempt: null,
        interaction: {
          id: "i",
          sourcePhase: "thought",
          kind: "clarification",
          question: "Précision ?",
          options: [],
          allowFreeText: true,
        },
      }),
      checkpoint,
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("waiting_user");
    expect(checkpoint).not.toHaveBeenCalled();
  });

  it("bloque si le budget est insuffisant", async () => {
    const ctx = context(["objective-a"]);
    ctx.budget.maxAttempts = 1;
    ctx.budget.attemptsUsed = 1;
    const result = await runMission(ctx, {
      runObjective: async () => success(),
      checkpoint: async () => ({
        missionId: "mission",
        objectiveKey: "objective-a",
        revisionId: "r",
        stateHash: "h",
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("blocked");
  });
});

describe("récupération inter-objectifs", () => {
  it("réobserve et retente une erreur de candidat une seule fois", async () => {
    const ctx = context(["objective-a"]);
    let calls = 0;
    const observe = vi.fn(async () => observation);
    const result = await runMission(ctx, {
      runObjective: async () => {
        calls += 1;
        return calls === 1 ? blockedCandidate() : success();
      },
      checkpoint: async () => ({
        missionId: "mission",
        objectiveKey: "objective-a",
        revisionId: "r",
        stateHash: "h",
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
      observe,
    });
    expect(result.status).toBe("completed");
    expect(calls).toBe(2);
    expect(observe).toHaveBeenCalledTimes(1);
  });

  it("bloque TOO_MANY_STEPS sans retry", async () => {
    const ctx = context(["objective-a"]);
    const result = await runMission(ctx, {
      runObjective: async () => ({
        ...blocked(),
        reason: "TOO_MANY_STEPS : Maximum 20 étapes.",
      }),
      checkpoint: async () => ({
        missionId: "mission",
        objectiveKey: "objective-a",
        revisionId: "r",
        stateHash: "h",
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("blocked");
    expect(result.progress.objectives[0]?.status).toBe("blocked");
  });

  it("détecte un cycle d’erreurs entre objectifs", async () => {
    const ctx = context(["objective-a", "objective-b"]);
    const result = await runMission(ctx, {
      runObjective: async () => blockedCandidate(),
      checkpoint: async () => ({
        missionId: "mission",
        objectiveKey: "objective-a",
        revisionId: "r",
        stateHash: "h",
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("blocked");
    expect(result.reason).toContain("Cycle");
  });
});

function blockedCandidate(): Extract<AgentLoopResult, { status: "failed" | "blocked" }> {
  return {
    status: "blocked",
    reason: "INVALID_CANDIDATE_ID : Candidat inconnu.",
    values: {},
    observation,
    attempts: 1,
    lastAttempt: null,
  };
}

import { acceptMissionObjectiveWithGaps } from "@/application/use-cases/visual-templates/agent-poc/mission-objective";

describe("accepted_with_gaps et dépendances", () => {
  it("continue les objectifs dépendants après acceptation avec écarts", async () => {
    const ctx = context(["objective-a", "objective-b"]);
    const definitionB = ctx.objectives[1];
    if (definitionB === undefined) throw new Error("fixture");
    ctx.objectives[1] = {
      ...definitionB,
      dependencies: ["objective-a"],
      dependencyModes: { "objective-a": "soft" },
    };
    ctx.progress = acceptMissionObjectiveWithGaps(
      ctx.progress,
      "objective-a",
      "user",
      "Écart accepté.",
    );
    const result = await runMission(ctx, {
      runObjective: async ({ objective }) =>
        objective.key === "objective-b" ? success() : blocked(),
      checkpoint: async ({ objective }) => ({
        missionId: "mission",
        objectiveKey: objective.key,
        revisionId: `rev-${objective.key}`,
        stateHash: `hash-${objective.key}`,
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("completed");
    expect(result.progress.objectives.find((o) => o.key === "objective-b")?.status).toBe(
      "satisfied",
    );
  });
});

describe("dépendances hard", () => {
  it("continue après accepted_with_gaps sur une dépendance hard", async () => {
    const ctx = context(["objective-a", "objective-b"]);
    const definitionB = ctx.objectives[1];
    if (definitionB === undefined) throw new Error("fixture");
    ctx.objectives[1] = { ...definitionB, dependencies: ["objective-a"] };
    ctx.progress = acceptMissionObjectiveWithGaps(
      ctx.progress,
      "objective-a",
      "user",
      "Écart accepté.",
    );
    const result = await runMission(ctx, {
      runObjective: async () => success(),
      checkpoint: async ({ objective }) => ({
        missionId: "mission",
        objectiveKey: objective.key,
        revisionId: "r",
        stateHash: "h",
        evidence: [{ kind: "state", description: "Hash." }],
      }),
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("completed");
    expect(result.progress.objectives.find((o) => o.key === "objective-b")?.status).toBe(
      "satisfied",
    );
  });
});

describe("objectifs d’audit et handoff", () => {
  it("ne checkpoint pas un audit et transmet son résultat au dépendant", async () => {
    const ctx = context(["objective-a", "objective-b"]);
    const audit = ctx.objectives[0];
    const mutation = ctx.objectives[1];
    if (audit === undefined || mutation === undefined) throw new Error("fixture");
    ctx.objectives[0] = { ...audit, type: "audit" };
    ctx.objectives[1] = { ...mutation, dependencies: ["objective-a"] };
    const checkpoints: string[] = [];
    let handoffsB: unknown[] = [];
    const result = await runMission(ctx, {
      runObjective: async (input) => {
        if (input.objective.key === "objective-b") {
          handoffsB = input.dependencyHandoffs;
        }
        return success();
      },
      checkpoint: async ({ objective }) => {
        checkpoints.push(objective.key);
        return {
          missionId: "mission",
          objectiveKey: objective.key,
          revisionId: "r",
          stateHash: "h",
          evidence: [{ kind: "state", description: "Hash." }],
        };
      },
      saveProgress: async () => undefined,
    });
    expect(result.status).toBe("completed");
    expect(checkpoints).toEqual(["objective-b"]);
    expect(handoffsB).toHaveLength(1);
    expect(result.progress.objectives[0]?.status).toBe("satisfied");
  });
});
