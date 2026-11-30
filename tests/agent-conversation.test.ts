import { describe, expect, it } from "vitest";
import {
  activeMission,
  beginMission,
  migrateAgentPocState,
  promoteCompletedMission,
  upsertMission,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import {
  applyKnowledgeToMemory,
  promoteMissionKnowledge,
} from "@/application/use-cases/visual-templates/agent-poc/agent-knowledge";
import { emptyAgentMemory } from "@/application/use-cases/visual-templates/agent-poc/agent-memory";
import type { AgentPocSessionState } from "@/application/use-cases/visual-templates/agent-poc/agent-session";

function legacy(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    stateVersion: 3,
    goal: "modifier les couleurs",
    status: "completed",
    acceptedValues: { primary: "#111" },
    acceptedHash: "hash-accepted",
    currentRevisionId: "rev-2",
    lastAttempt: null,
    interaction: null,
    memory: emptyAgentMemory(),
    messages: [{ role: "user", content: "modifie les couleurs" }],
    revisions: [{ id: "rev-1" }, { id: "rev-2" }],
    budget: {
      attemptsUsed: 2,
      startedAt: "2026-11-30T10:00:00.000Z",
      elapsedMs: 1_000,
      aiCallsUsed: 3,
    },
    ...overrides,
  };
}

function migrated(overrides: Record<string, unknown> = {}): AgentPocSessionState {
  const state = migrateAgentPocState(legacy(overrides), "2026-11-30T11:00:00.000Z");
  if (state === null) throw new Error("migration impossible");
  return state;
}

describe("conversation et missions", () => {
  it("interprète une session legacy comme une conversation à mission unique", () => {
    const state = migrated();
    const mission = activeMission(state.conversation);
    expect(state.version).toBe(2);
    expect(state.conversation.acceptedHash).toBe("hash-accepted");
    expect(state.conversation.activeMissionId).toBe("legacy-mission");
    expect(state.conversation.missions).toHaveLength(1);
    expect(mission?.status).toBe("completed");
  });

  it("conserve une conversation v2 portée par une session v1", () => {
    const state = migrated();
    const legacyWithConversation = { ...legacy(), conversation: state.conversation };
    expect(migrateAgentPocState(legacyWithConversation)).toEqual(state);
  });

  it("migre une session v2 sans la modifier", () => {
    const state = migrated();
    expect(migrateAgentPocState(state)).toEqual(state);
  });

  it("démarre une nouvelle mission sans perdre l’état accepté ni l’historique", () => {
    const state = migrated();
    const next = beginMission(state, {
      id: "mission-2",
      goal: "ajouter une page Services",
      now: "2026-11-30T12:00:00.000Z",
    });
    const mission = activeMission(next.conversation);
    expect(mission?.goal).toBe("ajouter une page Services");
    expect(mission?.status).toBe("active");
    expect(next.conversation.acceptedHash).toBe("hash-accepted");
    expect(next.conversation.messages).toEqual(state.conversation.messages);
    expect(next.conversation.missions).toHaveLength(2);
    expect(next.conversation.activeMissionId).toBe("mission-2");
    expect(mission?.budget).toEqual({
      attemptsUsed: 0,
      startedAt: "2026-11-30T12:00:00.000Z",
      elapsedMs: 0,
      aiCallsUsed: 0,
    });
  });

  it("propage uniquement les connaissances durables d’une mission terminée", () => {
    const memory = emptyAgentMemory();
    memory.constraints = ["Le profil partagé ne peut pas être modifié directement."];
    memory.validatedOperations = ["modifier le radius du bouton"];
    memory.errors = [
      {
        key: "hash|error",
        signature: "error",
        kind: "plan",
        message: "INVALID_CANDIDATE_ID temporaire",
        count: 1,
        baseHash: "hash",
        lastSeenAt: "2026-11-30T12:00:00.000Z",
      },
    ];
    const state = promoteCompletedMission(migrated({ status: "completed", memory }));
    expect(state.conversation.knowledge).toHaveLength(2);
    expect(state.conversation.knowledge.map((entry) => entry.kind)).toEqual([
      "constraint",
      "operation",
    ]);
    expect(state.conversation.knowledge.map((entry) => entry.value)).not.toContain(
      "INVALID_CANDIDATE_ID temporaire",
    );
  });

  it("ne promeut pas les connaissances d’une mission encore active", () => {
    const memory = emptyAgentMemory();
    memory.constraints = ["contrainte temporaire"];
    const state = promoteCompletedMission(migrated({ status: "active", memory }));
    expect(state.conversation.knowledge).toEqual([]);
  });

  it("isole budget et lease par mission", () => {
    const state = migrated({
      lease: {
        leaseId: "lease-1",
        ownerId: "owner-1",
        acquiredAt: "2026-11-30T11:00:00.000Z",
        expiresAt: "2026-11-30T11:01:30.000Z",
      },
    });
    const next = beginMission(state, {
      id: "mission-2",
      goal: "nouvelle mission",
      now: "2026-11-30T12:00:00.000Z",
    });
    const previous = next.conversation.missions.find((mission) => mission.id === "legacy-mission");
    const active = next.conversation.missions.find((mission) => mission.id === "mission-2");
    expect(previous?.budget.attemptsUsed).toBe(2);
    expect(previous?.lease?.leaseId).toBe("lease-1");
    expect(active?.budget.attemptsUsed).toBe(0);
    expect(active?.lease).toBeUndefined();
  });

  it("met à jour la mission active sans en créer une nouvelle", () => {
    const state = migrated();
    const mission = activeMission(state.conversation);
    if (mission === null) throw new Error("mission absente");
    const conversation = upsertMission(state.conversation, {
      ...mission,
      goal: "modifier le titre",
    });
    expect(conversation.missions).toHaveLength(1);
    expect(activeMission(conversation)?.goal).toBe("modifier le titre");
  });
});

describe("portée des connaissances", () => {
  it("réinjecte les connaissances durables dans la mémoire d’une nouvelle mission", () => {
    const memory = emptyAgentMemory();
    memory.constraints = ["Le profil partagé est en lecture seule."];
    const knowledge = promoteMissionKnowledge([], memory, "mission-1");
    const next = applyKnowledgeToMemory(emptyAgentMemory(), knowledge);
    expect(next.constraints).toContain("Le profil partagé est en lecture seule.");
  });

  it("ne transforme pas une erreur de tentative en connaissance", () => {
    const memory = emptyAgentMemory();
    const knowledge = promoteMissionKnowledge([], memory, "mission-1");
    expect(knowledge).toEqual([]);
  });
});
