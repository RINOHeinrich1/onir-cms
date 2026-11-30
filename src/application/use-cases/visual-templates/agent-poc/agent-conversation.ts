import type { TemplateParamValues } from "@/domain/template-params";
import { promoteMissionKnowledge } from "./agent-knowledge";
import { emptyAgentMemory } from "./agent-memory";
import type { AgentMissionSnapshot, AgentPocBudget, AgentPocSessionState } from "./agent-session";

const LEGACY_MISSION_ID = "legacy-mission";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function budget(value: unknown): AgentPocBudget {
  const entry = record(value);
  return {
    attemptsUsed: typeof entry?.attemptsUsed === "number" ? entry.attemptsUsed : 0,
    startedAt: typeof entry?.startedAt === "string" ? entry.startedAt : new Date().toISOString(),
    elapsedMs: typeof entry?.elapsedMs === "number" ? entry.elapsedMs : 0,
    aiCallsUsed: typeof entry?.aiCallsUsed === "number" ? entry.aiCallsUsed : 0,
  };
}

function legacyMission(state: Record<string, unknown>, now: string): AgentMissionSnapshot {
  const id = typeof state.missionId === "string" ? state.missionId : LEGACY_MISSION_ID;
  const mission: AgentMissionSnapshot = {
    id,
    goal: typeof state.goal === "string" ? state.goal : "",
    constraints: [],
    status:
      state.status === "waiting_user" ||
      state.status === "paused" ||
      state.status === "completed" ||
      state.status === "cancelled"
        ? state.status
        : "active",
    lastAttempt: (state.lastAttempt as AgentMissionSnapshot["lastAttempt"]) ?? null,
    interaction: (state.interaction as AgentMissionSnapshot["interaction"]) ?? null,
    memory: (state.memory as AgentMissionSnapshot["memory"]) ?? emptyAgentMemory(),
    budget: budget(state.budget),
    createdAt: now,
    updatedAt: now,
  };
  if (state.missionProgress !== undefined) {
    mission.missionProgress = state.missionProgress as AgentMissionSnapshot["missionProgress"];
  }
  if (state.missionObjectives !== undefined) {
    mission.missionObjectives =
      state.missionObjectives as AgentMissionSnapshot["missionObjectives"];
  }
  if (state.missionPending !== undefined) {
    mission.missionPending = state.missionPending;
  }
  if (record(state.lease) !== null) mission.lease = state.lease as AgentMissionSnapshot["lease"];
  return mission;
}

export function migrateAgentPocState(
  value: unknown,
  now = new Date().toISOString(),
): AgentPocSessionState | null {
  const state = record(value);
  if (state === null) return null;
  const storedConversation = record(state.conversation);
  if (
    (state.version === 2 || state.version === 1) &&
    storedConversation !== null &&
    storedConversation.version === 2
  ) {
    return {
      version: 2,
      stateVersion: typeof state.stateVersion === "number" ? state.stateVersion : 0,
      conversation: storedConversation as AgentPocSessionState["conversation"],
    };
  }
  if (state.version !== 1) return null;
  const mission = legacyMission(state, now);
  return {
    version: 2,
    stateVersion: typeof state.stateVersion === "number" ? state.stateVersion : 0,
    conversation: {
      version: 2,
      messages: Array.isArray(state.messages) ? state.messages : [],
      acceptedValues: (state.acceptedValues as TemplateParamValues) ?? {},
      acceptedHash: typeof state.acceptedHash === "string" ? state.acceptedHash : null,
      currentRevisionId:
        typeof state.currentRevisionId === "string" ? state.currentRevisionId : "initial",
      revisions: Array.isArray(state.revisions) ? state.revisions : [],
      knowledge: Array.isArray(state.conversation)
        ? []
        : Array.isArray(record(state.conversation)?.knowledge)
          ? (record(state.conversation)
              ?.knowledge as AgentPocSessionState["conversation"]["knowledge"])
          : [],
      activeMissionId: mission.id,
      missions: [mission],
    },
  };
}

export function activeMission(
  conversation: AgentPocSessionState["conversation"],
): AgentMissionSnapshot | null {
  if (conversation.activeMissionId === null) return null;
  return (
    conversation.missions.find((mission) => mission.id === conversation.activeMissionId) ?? null
  );
}

export function upsertMission(
  conversation: AgentPocSessionState["conversation"],
  mission: AgentMissionSnapshot,
): AgentPocSessionState["conversation"] {
  const exists = conversation.missions.some((entry) => entry.id === mission.id);
  return {
    ...conversation,
    activeMissionId: mission.id,
    missions: exists
      ? conversation.missions.map((entry) => (entry.id === mission.id ? mission : entry))
      : [...conversation.missions, mission],
  };
}

export function beginMission(
  state: AgentPocSessionState,
  input: { id: string; goal: string; now?: string },
): AgentPocSessionState {
  const now = input.now ?? new Date().toISOString();
  const budget: AgentPocBudget = {
    attemptsUsed: 0,
    startedAt: now,
    elapsedMs: 0,
    aiCallsUsed: 0,
  };
  const mission: AgentMissionSnapshot = {
    id: input.id,
    goal: input.goal,
    constraints: [],
    status: "active",
    lastAttempt: null,
    interaction: null,
    memory: emptyAgentMemory(),
    budget,
    previousMissionId: state.conversation.activeMissionId ?? undefined,
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...state,
    conversation: upsertMission(state.conversation, mission),
  };
}

export function promoteCompletedMission(state: AgentPocSessionState): AgentPocSessionState {
  const mission = activeMission(state.conversation);
  if (mission === null || mission.status !== "completed") return state;
  return {
    ...state,
    conversation: {
      ...state.conversation,
      knowledge: promoteMissionKnowledge(
        state.conversation.knowledge,
        mission.memory,
        mission.id,
        new Date().toISOString(),
      ),
    },
  };
}
