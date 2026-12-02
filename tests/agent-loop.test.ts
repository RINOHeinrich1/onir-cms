import { describe, expect, it, vi } from "vitest";
import type { AgentAttempt } from "@/application/use-cases/visual-templates/agent-poc/agent-attempt";
import {
  type AgentExecutionOutcome,
  type AgentLoopEvent,
  runAgentLoop,
} from "@/application/use-cases/visual-templates/agent-poc/agent-loop";
import type { AgentObservation } from "@/application/use-cases/visual-templates/agent-poc/agent-observation";

function observation(revision: number): AgentObservation {
  return {
    revision,
    stateHash: `state-${revision}`,
    counts: {
      pages: 0,
      regions: 0,
      blocks: 0,
      placements: 0,
      actions: 0,
      styles: 0,
    },
    pages: [],
    blocks: [],
    placements: [],
    actions: [],
    styles: [],
    render: {
      revision,
      text: `render-${revision}`,
      header: "",
      main: `render-${revision}`,
    },
  };
}

function execution(
  ok: boolean,
  values: AgentExecutionOutcome["values"] = {},
): AgentExecutionOutcome {
  return {
    ok,
    values,
    logs: [
      {
        stepId: "step-1",
        label: "Étape 1",
        operation: { op: "set" },
        status: "success",
        summary: "set",
        itemId: null,
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    errors: ok ? [] : ["postcondition"],
    referenceErrors: [],
    verification: { ok, checks: [] },
  };
}

describe("boucle agentique", () => {
  it("passe de la pensée à l’action puis à la décision de succès", async () => {
    const events: AgentLoopEvent[] = [];
    const success = await runAgentLoop({
      goal: "modifier le titre",
      values: {},
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "one" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(true),
        observeCandidate: async () => observation(2),
        restore: async () => observation(1),
        verify: async () => ({ satisfied: true, reason: "ok", missing: "" }),
        emit: (event) => events.push(event),
      },
    });

    expect(success.status).toBe("success");
    expect(success.attempts).toBe(1);
    expect(events.map((event) => event.phase)).toEqual(
      expect.arrayContaining([
        "initial-observation",
        "thought",
        "action",
        "observation",
        "decision",
      ]),
    );
  });

  it("rollback et retente après une exécution invalide", async () => {
    const restore = vi.fn(async () => observation(1));
    let attempts = 0;
    const seenAttempts: AgentAttempt[] = [];
    const result = await runAgentLoop({
      goal: "modifier le titre",
      values: {},
      ports: {
        initialObservation: async () => observation(1),
        plan: async (input) => {
          attempts += 1;
          if (attempts === 2 && input.lastAttempt !== null) seenAttempts.push(input.lastAttempt);
          return {
            status: "planned",
            rawPlan: { step: attempts },
            warnings: [],
            attempts: 1,
          };
        },
        execute: async () => execution(attempts > 1),
        observeCandidate: async () => observation(2),
        restore,
        verify: async () => ({ satisfied: true, reason: "ok", missing: "" }),
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("success");
    expect(result.attempts).toBe(2);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(seenAttempts[0]?.transactionStatus).toBe("rolled_back");
    expect(seenAttempts[0]?.steps[0]?.effect).toBe("rolled_back");
    expect(seenAttempts[0]?.steps[0]?.replayRequired).toBe(true);
  });

  it("attend la validation utilisateur quand seule la vérification sémantique échoue", async () => {
    const restore = vi.fn(async () => observation(1));
    const result = await runAgentLoop({
      goal: "arrondir les boutons",
      values: {},
      verificationEnabled: true,
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "style" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(true, { title: "modifié" }),
        observeCandidate: async () => observation(2),
        restore,
        verify: async () => ({
          satisfied: false,
          reason: "à confirmer",
          missing: "preuve visuelle",
        }),
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("awaiting_user_input");
    if (result.status !== "awaiting_user_input") return;
    expect(result.attempts).toBe(1);
    expect(result.interaction.sourcePhase).toBe("observation");
    expect(result.interaction.allowFreeText).toBe(true);
    expect(result.lastAttempt?.transactionStatus).toBe("applied");
    expect(result.lastAttempt?.steps[0]?.effect).toBe("applied_to_candidate");
    expect(restore).not.toHaveBeenCalled();
  });

  it("appelle la vérification sémantique uniquement pour un no-op déjà satisfait", async () => {
    const verify = vi.fn(async (_input: { goal: string }) => ({
      satisfied: true,
      reason: "déjà satisfait",
      missing: "",
    }));
    const result = await runAgentLoop({
      goal: "supprimer le style du hero",
      values: {},
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "unset" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(true),
        observeCandidate: async () => observation(1),
        restore: async () => observation(1),
        verify,
        emit: () => undefined,
      },
    });
    expect(result.status).toBe("success");
    expect(verify).toHaveBeenCalledTimes(1);
    expect(String(verify.mock.calls[0]?.[0].goal)).toContain(
      "Aucune valeur du template n’a changé",
    );
  });

  it("rejette un no-op quand la vérification sémantique le déclare non satisfait", async () => {
    const verify = vi.fn(async () => ({
      satisfied: false,
      reason: "la section équipe est absente",
      missing: "section Notre équipe",
    }));
    const result = await runAgentLoop({
      goal: "ajouter la section équipe",
      values: {},
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "compose" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(true),
        observeCandidate: async () => observation(1),
        restore: async () => observation(1),
        verify,
        emit: () => undefined,
      },
    });
    expect(result.status).toBe("failed");
    if (result.status !== "failed") return;
    expect(result.reason).toContain("section Notre équipe");
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("rejette un diff qui ne touche pas la cible de l’objectif", async () => {
    const result = await runAgentLoop({
      goal: "ajouter un bloc services",
      values: { accent: "red" },
      objectiveType: "mutation",
      objectiveScope: { collections: ["blocks"] },
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "set" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(true, { accent: "blue" }),
        observeCandidate: async () => observation(2),
        restore: async () => observation(1),
        verify: async () => ({ satisfied: true, reason: "", missing: "" }),
        emit: () => undefined,
      },
    });
    expect(result.status).toBe("failed");
    if (result.status !== "failed") return;
    expect(result.reason).toContain("cible");
  });

  it("demande une clarification en pensée sans exécuter", async () => {
    let executed = false;
    const result = await runAgentLoop({
      goal: "change le bouton",
      values: {},
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "clarification",
          message: "Quel bouton faut-il modifier ?",
          rawPlan: null,
          warnings: [],
          attempts: 1,
        }),
        execute: async () => {
          executed = true;
          return execution(true);
        },
        observeCandidate: async () => observation(2),
        restore: async () => observation(1),
        verify: async () => ({ satisfied: true, reason: "", missing: "" }),
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("clarification");
    if (result.status !== "clarification") return;
    expect(result.interaction.sourcePhase).toBe("thought");
    expect(result.interaction.allowFreeText).toBe(true);
    expect(executed).toBe(false);
  });

  it("bloque quand le planner repropose le même plan", async () => {
    const result = await runAgentLoop({
      goal: "modifier le titre",
      values: {},
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "same" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(false),
        observeCandidate: async () => observation(2),
        restore: async () => observation(1),
        verify: async () => ({ satisfied: false, reason: "non", missing: "titre" }),
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("blocked");
    expect(result.attempts).toBe(2);
  });
});

describe("cohérence transactionnelle", () => {
  it("restaure le candidat quand le vérificateur est indisponible", async () => {
    const restore = vi.fn(async () => observation(1));
    let plans = 0;
    const result = await runAgentLoop({
      goal: "modifier",
      values: {},
      verificationEnabled: true,
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => {
          plans += 1;
          return { status: "planned", rawPlan: { step: "one" }, warnings: [], attempts: 1 };
        },
        execute: async () => execution(true),
        observeCandidate: async () => observation(2),
        restore,
        verify: async () => {
          throw new Error("timeout");
        },
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("blocked");
    if (result.status !== "blocked") return;
    expect(result.reason).toContain("Vérification indisponible");
    expect(restore).toHaveBeenCalledTimes(1);
    expect(plans).toBe(1);
  });

  it("restaure le candidat quand son observation échoue", async () => {
    const restore = vi.fn(async () => observation(1));
    const result = await runAgentLoop({
      goal: "modifier",
      values: {},
      verificationEnabled: true,
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => ({
          status: "planned",
          rawPlan: { step: "one" },
          warnings: [],
          attempts: 1,
        }),
        execute: async () => execution(true),
        observeCandidate: async () => {
          throw new Error("preview timeout");
        },
        restore,
        verify: async () => ({ satisfied: true, reason: "", missing: "" }),
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("blocked");
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it("s’arrête sans retry quand le rollback échoue", async () => {
    let plans = 0;
    const result = await runAgentLoop({
      goal: "modifier",
      values: {},
      verificationEnabled: true,
      ports: {
        initialObservation: async () => observation(1),
        plan: async () => {
          plans += 1;
          return { status: "planned", rawPlan: { step: "one" }, warnings: [], attempts: 1 };
        },
        execute: async () => execution(true),
        observeCandidate: async () => observation(2),
        restore: async () => {
          throw new Error("storage down");
        },
        verify: async () => {
          throw new Error("ai down");
        },
        emit: () => undefined,
      },
    });

    expect(result.status).toBe("inconsistent");
    if (result.status !== "inconsistent") return;
    expect(result.initialError).toContain("Vérification indisponible");
    expect(result.rollbackError).toContain("storage down");
    expect(result.lastAttempt.transactionStatus).toBe("inconsistent");
    expect(plans).toBe(1);
  });
});
