import type { TemplateParamValues } from "@/domain/template-params";
import type { AgentAttempt } from "./agent-attempt";
import type { AgentInteractionRequest } from "./agent-interaction";
import type { AgentKnowledgeEntry } from "./agent-knowledge";
import type { AgentOperationalMemory } from "./agent-memory";
import type { ConversationContextSummary } from "./conversation-summary";
import type { MissionObjective, MissionProgress } from "./mission-objective";

export type AgentPocStatus = "active" | "waiting_user" | "paused" | "completed" | "cancelled";

export type MissionLease = {
  leaseId: string;
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
};

export type AgentPocBudget = {
  attemptsUsed: number;
  startedAt: string;
  elapsedMs: number;
  aiCallsUsed: number;
};

export type AgentMissionSnapshot = {
  id: string;
  goal: string;
  constraints: string[];
  status: AgentPocStatus;
  lastAttempt: AgentAttempt | null;
  interaction: AgentInteractionRequest | null;
  memory: AgentOperationalMemory;
  missionProgress?: MissionProgress | undefined;
  missionObjectives?: MissionObjective[] | undefined;
  missionPending?: unknown | undefined;
  budget: AgentPocBudget;
  lease?: MissionLease | undefined;
  previousMissionId?: string | undefined;
  createdAt: string;
  updatedAt: string;
};

export type AgentConversationSnapshot = {
  version: 2;
  messages: unknown[];
  acceptedValues: TemplateParamValues;
  acceptedHash: string | null;
  currentRevisionId: string;
  revisions: unknown[];
  knowledge: AgentKnowledgeEntry[];
  activeMissionId: string | null;
  missions: AgentMissionSnapshot[];
  summary?: ConversationContextSummary | undefined;
};

export type AgentPocSessionState = {
  version: 2;
  stateVersion: number;
  conversation: AgentConversationSnapshot;
};
