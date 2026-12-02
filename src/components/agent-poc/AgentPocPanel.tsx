"use client";

import { useEffect, useRef, useState } from "react";
import { searchPreviewEvidence } from "@/application/use-cases/preview-evidence/search-preview-evidence";
import type { AgentAttempt } from "@/application/use-cases/visual-templates/agent-poc/agent-attempt";
import {
  activeMission,
  migrateAgentPocState,
  upsertMission,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import type { AgentInteractionRequest } from "@/application/use-cases/visual-templates/agent-poc/agent-interaction";
import {
  type AgentKnowledgeEntry,
  applyKnowledgeToMemory,
  promoteMissionKnowledge,
} from "@/application/use-cases/visual-templates/agent-poc/agent-knowledge";
import {
  type AgentExecutionOutcome,
  type AgentLoopEvent,
  type AgentPlanOutcome,
  type AgentRenderEvidence,
  type AgentVerifyOutcome,
  runAgentLoop,
} from "@/application/use-cases/visual-templates/agent-poc/agent-loop";
import {
  type AgentOperationalMemory,
  emptyAgentMemory,
} from "@/application/use-cases/visual-templates/agent-poc/agent-memory";
import {
  type AgentObservation,
  type AgentRenderObservation,
  buildAgentObservation,
} from "@/application/use-cases/visual-templates/agent-poc/agent-observation";
import type {
  AgentMissionSnapshot,
  AgentPocSessionState,
  AgentPocStatus,
  MissionLease,
} from "@/application/use-cases/visual-templates/agent-poc/agent-session";
import {
  type AgentTimeouts,
  DEFAULT_AGENT_TIMEOUTS,
} from "@/application/use-cases/visual-templates/agent-poc/agent-timeouts";
import {
  type ConversationContextSummary,
  conversationMessagesToSummarize,
  estimateConversationContextTokens,
  shouldSummarizeConversation,
} from "@/application/use-cases/visual-templates/agent-poc/conversation-summary";
import {
  buildMissionFailureReport,
  buildStandaloneFailureReport,
  formatMissionFailureReport,
  type MissionFailureReport,
} from "@/application/use-cases/visual-templates/agent-poc/mission-failure-report";
import {
  acceptMissionObjectiveWithGaps,
  appendUserClarification,
  type MissionCheckpoint,
  type MissionObjective,
  type MissionProgress,
  reopenAllMissionObjectives,
  reopenMissionObjective,
  validateMissionCheckpoint,
  validateObjectiveEvidence,
} from "@/application/use-cases/visual-templates/agent-poc/mission-objective";
import {
  type MissionPendingInteraction,
  runMission,
} from "@/application/use-cases/visual-templates/agent-poc/run-mission";
import { decideTurnAction } from "@/application/use-cases/visual-templates/agent-poc/turn-action";
import type { MissionValidationReport } from "@/application/use-cases/visual-templates/agent-poc/validate-mission";
import { diffTemplateValues } from "@/application/use-cases/visual-templates/agent-poc/value-diff";
import type { TemplateAnalysisContext } from "@/application/use-cases/visual-templates/template-analysis-context";
import type { TemplateEditPlan } from "@/domain/template-edit-plan";
import type { TemplateParamValues } from "@/domain/template-params";
import { createBrowserPreviewDomSource } from "@/infrastructure/browser/preview-dom-source";
import styles from "./AgentPocPanel.module.css";
import {
  AgentCancelledError,
  AgentHttpError,
  AgentTimeoutError,
  fetchWithTimeout,
  requireOk,
} from "./agent-request";
import {
  assistantResultMessage,
  type ChatMessage,
  cancelledMessage,
  cloneValues,
  conversationHistory,
  inconsistentMessage,
  messageId,
  type RevisionSnapshot,
} from "./agent-ui";

type PlanResponse = {
  status: "planned" | "clarification" | "noop" | "rejected";
  plan: TemplateEditPlan | null;
  warnings: string[];
  attempts: number;
  planRaw: unknown;
  skills: Array<{ id: string; version: string; confidence: number; reason: string }>;
  clarification: string | null;
  errors: string[];
  contextHash?: string;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
};

const MISSION_MAX_ATTEMPTS = 40;

type ExecuteResponse = {
  ok: boolean;
  values: TemplateParamValues;
  proposal?: { operations: unknown[]; warnings?: string[] } | null;
  logs: AgentExecutionOutcome["logs"];
  errors: string[];
  referenceErrors: string[];
  verification: AgentExecutionOutcome["verification"];
};

type LeaseViewStatus = "free" | "mine" | "busy" | "expired" | "lost";

type LeaseView = {
  status: LeaseViewStatus;
  ownerId?: string;
  expiresAt?: string;
};

const LEASE_TTL_MS = 90_000;
const LEASE_RENEW_MS = 30_000;

type PendingInteraction = {
  assistantId: string;
  request: AgentInteractionRequest;
  values: TemplateParamValues | null;
  observation: AgentObservation | null;
  baseValues: TemplateParamValues;
  baseObservation: AgentObservation;
  lastAttempt: AgentAttempt | null;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw new Error("Demande annulée");
}

function createMessage(
  role: ChatMessage["role"],
  content: string,
  options: {
    status?: NonNullable<ChatMessage["status"]>;
    trace?: AgentLoopEvent[];
    requestId?: string;
    revisionId?: string;
    analysisContext?: TemplateAnalysisContext;
  } = {},
): ChatMessage {
  return {
    id: messageId(role, Number(`${Date.now()}${Math.floor(Math.random() * 1000)}`)),
    role,
    content,
    at: new Date().toISOString(),
    ...(options.status === undefined ? {} : { status: options.status }),
    ...(options.trace === undefined ? {} : { trace: options.trace }),
    ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
    ...(options.revisionId === undefined ? {} : { revisionId: options.revisionId }),
    ...(options.analysisContext === undefined ? {} : { analysisContext: options.analysisContext }),
  };
}

function normalizePersistedMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) =>
    message.role === "assistant" && message.status === "running"
      ? {
          ...message,
          content: message.content === "" ? "Exécution interrompue." : message.content,
          status: "cancelled" as const,
        }
      : message,
  );
}

function objectiveExecutionGoal(
  objective: MissionObjective,
  dependencyHandoffs: unknown[] = [],
): string {
  return [
    objective.goal,
    `Contraintes : ${objective.constraints.join(" ; ") || "aucune"}`,
    `Critères d’acceptation : ${objective.acceptanceCriteria.join(" ; ")}`,
    `Preuves attendues : ${objective.evidence.map((entry) => entry.kind).join(", ")}`,
    `Périmètre : ${JSON.stringify(objective.scope ?? {})}`,
    `Dépendances : ${objective.dependencies.join(", ") || "aucune"}`,
    `Résultats des dépendances : ${JSON.stringify(dependencyHandoffs)}`,
  ].join("\n");
}

type ConversationSummary = {
  id: string;
  status: "active" | "archived";
  title: string;
  surface: "page" | "widget";
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  activeMissionId: string | null;
  missionStatus: string | null;
};

function IconChat() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M21 12a8 8 0 0 1-8 8H7l-4 3v-5.5A8 8 0 1 1 21 12Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconChatPlus() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M21 11.5a8 8 0 0 1-8 8H7l-4 3v-5.5A8 8 0 1 1 21 11.5Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path d="M12 8v6M9 11h6" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
    </svg>
  );
}

function IconConversations() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M4 5h11v9H8l-4 3V5Zm16 5v9l-3-2h-6v-2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconPreview() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <circle cx="12" cy="12" r="2.8" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function IconSend() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M21 3 10.5 13.5M21 3l-6.75 18-3.75-7.5L3 9.75 21 3Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

type TraceTone = "ok" | "run" | "warn" | "err" | "wait";

function traceTone(status: string | undefined): TraceTone {
  if (
    status === "success" ||
    status === "satisfied" ||
    status === "completed" ||
    status === "validated" ||
    status === "ok" ||
    status === "passed"
  ) {
    return "ok";
  }
  if (status === "running" || status === "active" || status === "in_progress") return "run";
  if (status === "warning" || status === "accepted_with_gaps" || status === "waiting_user") {
    return "warn";
  }
  if (
    status === "error" ||
    status === "failed" ||
    status === "blocked" ||
    status === "inconsistent" ||
    status === "non_conforme"
  ) {
    return "err";
  }
  return "wait";
}

function TraceStateIcon({ status }: { status: string | undefined }) {
  const tone = traceTone(status);
  if (tone === "run") {
    return (
      <svg
        aria-hidden="true"
        className={`${styles.treeState} ${styles.treeStateRun}`}
        data-status={tone}
        fill="none"
        viewBox="0 0 24 24"
      >
        <path d="M12 3a9 9 0 1 1-9 9" />
      </svg>
    );
  }
  if (tone === "ok") {
    return (
      <svg
        aria-hidden="true"
        className={styles.treeState}
        data-status={tone}
        fill="none"
        viewBox="0 0 24 24"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 3 3 5-6" />
      </svg>
    );
  }
  if (tone === "warn") {
    return (
      <svg
        aria-hidden="true"
        className={styles.treeState}
        data-status={tone}
        fill="none"
        viewBox="0 0 24 24"
      >
        <path d="M10.4 4.5 2.5 18a1.5 1.5 0 0 0 1.3 2.2h16.4a1.5 1.5 0 0 0 1.3-2.2L13.6 4.5a1.8 1.8 0 0 0-3.2 0Z" />
        <path d="M12 9v4M12 16h.01" />
      </svg>
    );
  }
  if (tone === "err") {
    return (
      <svg
        aria-hidden="true"
        className={styles.treeState}
        data-status={tone}
        fill="none"
        viewBox="0 0 24 24"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="m9 9 6 6m0-6-6 6" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={styles.treeState}
      data-status={tone}
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle cx="12" cy="12" r="9" strokeDasharray="2.5 3" />
    </svg>
  );
}

function TraceChevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" className={styles.treeChevron} fill="none" viewBox="0 0 24 24">
      {open ? <path d="m6 9 6 6 6-6" /> : <path d="m9 18 6-6-6-6" />}
    </svg>
  );
}

function traceMeta(event: AgentLoopEvent): string[] {
  const values: string[] = [];
  if (event.at !== undefined) {
    values.push(new Date(event.at).toLocaleTimeString());
  }
  if (event.durationMs !== undefined) values.push(`${Math.round(event.durationMs)} ms`);
  if (event.tokensIn !== undefined || event.tokensOut !== undefined) {
    values.push(`${event.tokensIn ?? 0} in / ${event.tokensOut ?? 0} out`);
  }
  if (event.model !== undefined) values.push(event.model);
  if (event.cacheHit === true) values.push("cache hit");
  if (event.errorCode !== undefined) values.push(event.errorCode);
  return values;
}

function TreatmentTree({
  messages,
  objectives,
  progress,
  validationReport,
  missionStatus,
  analysisContext,
  leaseActive,
  onRetry,
  retryDisabled,
}: {
  messages: ChatMessage[];
  objectives: MissionObjective[];
  progress: MissionProgress | undefined;
  validationReport: MissionValidationReport | null;
  missionStatus: AgentPocStatus;
  analysisContext?: TemplateAnalysisContext | undefined;
  leaseActive: boolean;
  onRetry: (key: string) => void;
  retryDisabled: boolean;
}) {
  const [opened, setOpened] = useState<Set<string>>(
    () => new Set(["root", "decomposition", "execution", "validation"]),
  );
  const events = messages.flatMap((message) => message.trace ?? []);
  const conversationEvents = events.filter((event) => event.objectiveKey === undefined);
  const eventsByObjective = new Map<string, AgentLoopEvent[]>();
  const eventObjectiveKeys: string[] = [];
  for (const event of events) {
    if (event.objectiveKey === undefined) continue;
    if (!eventsByObjective.has(event.objectiveKey)) eventObjectiveKeys.push(event.objectiveKey);
    const bucket = eventsByObjective.get(event.objectiveKey) ?? [];
    bucket.push(event);
    eventsByObjective.set(event.objectiveKey, bucket);
  }
  const objectiveKeys = [
    ...new Set([...objectives.map((item) => item.key), ...eventObjectiveKeys]),
  ];
  const objectiveDefinitions = objectiveKeys.map((key) => {
    const existing = objectives.find((item) => item.key === key);
    if (existing !== undefined) return existing;
    const first = eventsByObjective.get(key)?.find((event) => event.objectiveTitle !== undefined);
    return {
      key,
      title: first?.objectiveTitle ?? key,
      goal: first?.objectiveGoal ?? "",
    };
  });
  const allKeys = new Set<string>(["root", "decomposition", "execution", "context", "validation"]);
  for (const objective of objectiveDefinitions) {
    allKeys.add(`objective:${objective.key}`);
    const objectiveEvents = eventsByObjective.get(objective.key) ?? [];
    for (const event of objectiveEvents) {
      if (event.attempt !== undefined) allKeys.add(`${objective.key}:attempt:${event.attempt}`);
    }
  }
  const toggle = (key: string): void => {
    setOpened((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const expandAll = (): void => setOpened(new Set(allKeys));
  const collapseAll = (): void => setOpened(new Set());

  const renderEvent = (event: AgentLoopEvent, key: string) => {
    const visualStatus = event.status === "running" && !leaseActive ? "interrupted" : event.status;
    return (
      <div key={key} className={styles.treeLeaf} data-status={visualStatus}>
        <span className={styles.treeLeafIcon}>
          <TraceStateIcon status={visualStatus} />
        </span>
        <div className={styles.treeLeafBody}>
          <span className={styles.treeLeafTitle}>{event.title}</span>
          {event.detail === undefined || event.detail === "" ? null : (
            <p className={styles.treeDetail}>{event.detail}</p>
          )}
          {event.renderEvidence === undefined ? null : (
            <div className={styles.treeEvidence}>
              <strong>Preuves DOM · {event.renderEvidence.confidence}</strong>
              {event.renderEvidence.candidates.slice(0, 5).map((candidate) => (
                <div key={candidate.path} className={styles.treeDiffItem}>
                  <code>{candidate.path}</code>
                  <span>
                    {candidate.tag}
                    {candidate.id === null ? "" : `#${candidate.id}`} · {candidate.score}
                  </span>
                </div>
              ))}
              {event.renderEvidence.chosenCandidate === undefined ? null : (
                <small>Choisi : {event.renderEvidence.chosenCandidate}</small>
              )}
            </div>
          )}
          {event.changes === undefined || event.changes.length === 0 ? null : (
            <div className={styles.treeDiff}>
              {event.changes.slice(0, 12).map((change) => (
                <div key={change.path} className={styles.treeDiffItem}>
                  <code>{change.path === "" ? "(racine)" : change.path}</code>
                  <span>
                    {JSON.stringify(change.before)} → {JSON.stringify(change.after)}
                  </span>
                </div>
              ))}
              {event.changes.length > 12 ? (
                <small>+ {event.changes.length - 12} autre(s) changement(s)</small>
              ) : null}
            </div>
          )}
          {traceMeta(event).length === 0 ? null : (
            <small className={styles.treeEventMeta}>{traceMeta(event).join(" · ")}</small>
          )}
        </div>
      </div>
    );
  };

  const renderObjective = (objective: { key: string; title: string; goal: string }) => {
    const state = progress?.objectives.find((entry) => entry.key === objective.key);
    const events = eventsByObjective.get(objective.key) ?? [];
    const persistedStatus =
      state?.status ??
      [...events].reverse().find((event) => event.status !== undefined)?.status ??
      "pending";
    const objectiveStatus =
      persistedStatus === "running" && !leaseActive ? "interrupted" : persistedStatus;
    const attempts = new Map<number, AgentLoopEvent[]>();
    for (const event of events) {
      const attempt = event.attempt ?? 0;
      attempts.set(attempt, [...(attempts.get(attempt) ?? []), event]);
    }
    const objectiveKey = `objective:${objective.key}`;
    const isOpen = opened.has(objectiveKey);
    const hasChildren = events.length > 0 || objective.goal.trim() !== "";
    return (
      <div key={objective.key} className={styles.treeNode}>
        <button
          type="button"
          className={styles.treeRow}
          aria-expanded={hasChildren ? isOpen : undefined}
          onClick={() => hasChildren && toggle(objectiveKey)}
        >
          {hasChildren ? <TraceChevron open={isOpen} /> : <span className={styles.treeSpacer} />}
          <TraceStateIcon status={objectiveStatus} />
          <span className={styles.treeLabel}>
            {objective.title}
            <small>{objectiveStatus === "interrupted" ? "interrompu" : objectiveStatus}</small>
          </span>
        </button>
        {isOpen ? (
          <div className={styles.treeChildren}>
            <p className={styles.treeDetail}>{objective.goal}</p>
            {objectiveStatus === "accepted_with_gaps" ||
            objectiveStatus === "blocked" ||
            objectiveStatus === "failed" ||
            objectiveStatus === "interrupted" ? (
              <button
                type="button"
                className={styles.treeRetry}
                disabled={retryDisabled}
                onClick={() => onRetry(objective.key)}
              >
                Réessayer
              </button>
            ) : null}
            {[...attempts.entries()].map(([attempt, attemptEvents]) => {
              const attemptKey = `${objective.key}:attempt:${attempt}`;
              const attemptOpen = opened.has(attemptKey);
              const attemptStatus =
                attemptEvents.find((event) => event.status === "error")?.status ??
                attemptEvents.find((event) => event.status === "warning")?.status ??
                attemptEvents.find((event) => event.status === "running")?.status ??
                attemptEvents[0]?.status;
              if (attempt === 0) {
                return attemptEvents.map((event, index) =>
                  renderEvent(event, `${objective.key}:event:${index}`),
                );
              }
              return (
                <div key={attemptKey} className={styles.treeNode}>
                  <button
                    type="button"
                    className={styles.treeRow}
                    aria-expanded={attemptOpen}
                    onClick={() => toggle(attemptKey)}
                  >
                    <TraceChevron open={attemptOpen} />
                    <TraceStateIcon status={attemptStatus} />
                    <span className={styles.treeLabel}>Tentative {attempt}</span>
                  </button>
                  {attemptOpen ? (
                    <div className={styles.treeChildren}>
                      {attemptEvents.map((event, index) =>
                        renderEvent(event, `${attemptKey}:event:${index}`),
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  const validationStatus = validationReport?.status ?? "en attente";
  const validationOpen = opened.has("validation");
  return (
    <section className={styles.tree} aria-label="Journal des traitements">
      <div className={styles.treeBar}>
        <button
          type="button"
          className={styles.treeRoot}
          aria-expanded={opened.has("root")}
          onClick={() => toggle("root")}
        >
          <TraceChevron open={opened.has("root")} />
          <span className={styles.treeRootTitle}>Détails du traitement</span>
          <span className={styles.treeMeta}>{objectiveDefinitions.length} objectif(s)</span>
        </button>
        <button
          type="button"
          className={styles.treeTool}
          aria-label="Tout déplier"
          title="Tout déplier"
          onClick={expandAll}
        >
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
            <path d="m7 8 5-5 5 5M7 16l5 5 5-5M4 12h16" />
          </svg>
        </button>
        <button
          type="button"
          className={styles.treeTool}
          aria-label="Tout replier"
          title="Tout replier"
          onClick={collapseAll}
        >
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
            <path d="m7 3 5 5 5-5M7 21l5-5 5 5M4 12h16" />
          </svg>
        </button>
      </div>
      {opened.has("root") ? (
        <div className={styles.treeBody}>
          {conversationEvents.length === 0 ? null : (
            <div className={styles.treeNode}>
              <button
                type="button"
                className={styles.treeRow}
                aria-expanded={opened.has("execution")}
                onClick={() => toggle("execution")}
              >
                <TraceChevron open={opened.has("execution")} />
                <TraceStateIcon status={conversationEvents.at(-1)?.status} />
                <span className={styles.treeLabel}>
                  Routage et étapes générales
                  <small>{conversationEvents.length} étape(s)</small>
                </span>
              </button>
              {opened.has("execution") ? (
                <div className={styles.treeChildren}>
                  {conversationEvents.map((event, index) =>
                    renderEvent(event, `general:event:${index}`),
                  )}
                </div>
              ) : null}
            </div>
          )}
          {analysisContext === undefined ? null : (
            <div className={styles.treeNode}>
              <button
                type="button"
                className={styles.treeRow}
                aria-expanded={opened.has("context")}
                onClick={() => toggle("context")}
              >
                <TraceChevron open={opened.has("context")} />
                <TraceStateIcon status="success" />
                <span className={styles.treeLabel}>
                  Contexte du Template
                  <small>
                    {analysisContext.schema.length} paramètre(s) · {analysisContext.skills.length}{" "}
                    skill(s)
                  </small>
                </span>
              </button>
              {opened.has("context") ? (
                <div className={styles.treeChildren}>
                  <p className={styles.treeDetail}>
                    {analysisContext.templateId} · {analysisContext.templateVersion} ·{" "}
                    {analysisContext.contextHash}
                  </p>
                  <div className={styles.treeContextGroup}>
                    <strong>Paramètres</strong>
                    {analysisContext.schema.length === 0 ? (
                      <span>Aucun paramètre.</span>
                    ) : (
                      analysisContext.schema.map((param) => (
                        <div key={param.key} className={styles.treeContextItem}>
                          <span>{param.label}</span>
                          <code>{param.key}</code>
                          <small>{param.type}</small>
                        </div>
                      ))
                    )}
                  </div>
                  <div className={styles.treeContextGroup}>
                    <strong>Collections</strong>
                    {analysisContext.capabilities.collections.length === 0 ? (
                      <span>Aucune collection.</span>
                    ) : (
                      analysisContext.capabilities.collections.map((collection) => (
                        <div key={collection.param} className={styles.treeContextItem}>
                          <span>{collection.label}</span>
                          <code>{collection.param}</code>
                          <small>{collection.fields.join(", ")}</small>
                        </div>
                      ))
                    )}
                  </div>
                  <div className={styles.treeContextGroup}>
                    <strong>Actions</strong>
                    <span>
                      {analysisContext.capabilities.actionKinds.length === 0
                        ? "Aucune action."
                        : analysisContext.capabilities.actionKinds.join(", ")}
                    </span>
                  </div>
                  <div className={styles.treeContextGroup}>
                    <strong>Règles d’insertion</strong>
                    {analysisContext.capabilities.insertion.length === 0 ? (
                      <span>Aucune règle.</span>
                    ) : (
                      analysisContext.capabilities.insertion.map((rule) => (
                        <div
                          key={`${rule.parentKind}:${rule.childCollection}:${rule.slot}`}
                          className={styles.treeContextItem}
                        >
                          <span>{rule.parentKind}</span>
                          <code>{rule.childCollection}</code>
                          <small>{rule.allowedKinds.join(", ")}</small>
                        </div>
                      ))
                    )}
                  </div>
                  <div className={styles.treeContextGroup}>
                    <strong>Skills</strong>
                    {analysisContext.skills.length === 0 ? (
                      <span>Aucun skill.</span>
                    ) : (
                      analysisContext.skills.map((skill) => (
                        <div key={skill.id} className={styles.treeContextItem}>
                          <span>{skill.title}</span>
                          <code>{skill.id}</code>
                          <small>{skill.operations.allowed.join(", ")}</small>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          )}
          <div className={styles.treeNode}>
            <button
              type="button"
              className={styles.treeRow}
              aria-expanded={opened.has("decomposition")}
              onClick={() => toggle("decomposition")}
            >
              <TraceChevron open={opened.has("decomposition")} />
              <TraceStateIcon status={missionStatus} />
              <span className={styles.treeLabel}>
                Décomposition de la mission
                <small>{objectiveDefinitions.length} objectif(s)</small>
              </span>
            </button>
            {opened.has("decomposition") ? (
              <div className={styles.treeChildren}>
                {objectiveDefinitions.length === 0 ? (
                  <p className={styles.treeEmpty}>Aucun objectif pour le moment.</p>
                ) : (
                  objectiveDefinitions.map(renderObjective)
                )}
              </div>
            ) : null}
          </div>
          <div className={styles.treeNode}>
            <button
              type="button"
              className={styles.treeRow}
              aria-expanded={validationOpen}
              onClick={() => toggle("validation")}
            >
              <TraceChevron open={validationOpen} />
              <TraceStateIcon status={validationStatus} />
              <span className={styles.treeLabel}>
                Validation globale
                <small>{validationReport === null ? "non lancée" : validationReport.status}</small>
              </span>
            </button>
            {validationOpen && validationReport !== null ? (
              <div className={styles.treeChildren}>
                {validationReport.criteria.map((criterion) => (
                  <div
                    key={criterion.id}
                    className={styles.treeLeaf}
                    data-status={criterion.status}
                  >
                    <TraceStateIcon status={criterion.status} />
                    <div className={styles.treeLeafBody}>
                      <span className={styles.treeLeafTitle}>{criterion.label}</span>
                      {criterion.detail === undefined ? null : (
                        <p className={styles.treeDetail}>{criterion.detail}</p>
                      )}
                    </div>
                  </div>
                ))}
                {validationReport.gaps.length === 0 ? null : (
                  <p className={styles.treeDetail}>Écarts : {validationReport.gaps.join(" ; ")}</p>
                )}
                {validationReport.corrections.length === 0 ? null : (
                  <p className={styles.treeDetail}>
                    Corrections :{" "}
                    {validationReport.corrections.map((entry) => entry.title).join(" ; ")}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function IconHistory() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M4 10a8 8 0 1 1 2.3 6.7M4 4v6h6M12 7v5l3 2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconCompress() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M4 7h16M7 3v4m10-4v4M7 17v4m10-4v4M4 17h16M9 12h6m-3-3v6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconResetTemplate() {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path
        d="M4 4v6h6M4.5 10a8 8 0 1 1 1.7 7"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconCopy() {
  return (
    <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 24 24" width="16">
      <rect height="13" rx="2" stroke="currentColor" strokeWidth="2" width="13" x="8" y="8" />
      <path
        d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

function IconRestore() {
  return (
    <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 24 24" width="16">
      <path
        d="M4 10a8 8 0 1 1 2.3 6.7M4 4v6h6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

export function AgentPocPanel({
  linkId,
  surface,
  initialParams,
  templateId,
  templateVersion,
  label,
  timeouts = DEFAULT_AGENT_TIMEOUTS,
  initialSessionId = null,
}: {
  linkId: string;
  surface: "page" | "widget";
  initialParams: TemplateParamValues;
  templateId: string | null;
  templateVersion: string | null;
  label: string;
  timeouts?: AgentTimeouts;
  initialSessionId?: string | null;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeLoadRef = useRef(0);
  const currentParamsRef = useRef<TemplateParamValues>(initialParams);
  const currentTokenRef = useRef<string | null>(null);
  const revisionRef = useRef(0);
  const runAbortRef = useRef<AbortController | null>(null);
  const cancelRequestedRef = useRef(false);
  const candidateAppliedRef = useRef(false);
  const activeRequestRef = useRef("");
  const activeAssistantRef = useRef<string | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const analysisContextRef = useRef<TemplateAnalysisContext | null>(null);
  const traceRef = useRef<AgentLoopEvent[]>([]);
  const historyRef = useRef<ReturnType<typeof conversationHistory>>([]);
  const sessionIdRef = useRef<string | null>(null);
  const missionIdRef = useRef<string | null>(null);
  const missionsRef = useRef<AgentMissionSnapshot[]>([]);
  const leaseRawRef = useRef<MissionLease | null>(null);
  const missionAttemptsRef = useRef(0);
  const missionElapsedMsRef = useRef(0);
  const missionRunStartedAtRef = useRef<number | null>(null);
  const missionStartedAtRef = useRef(new Date().toISOString());
  const missionStatusRef = useRef<AgentPocStatus>("active");
  const lastAttemptRef = useRef<AgentAttempt | null>(null);
  const memoryRef = useRef<AgentOperationalMemory>(emptyAgentMemory());
  const knowledgeRef = useRef<AgentKnowledgeEntry[]>([]);
  const summaryRef = useRef<ConversationContextSummary | null>(null);
  const stateVersionRef = useRef(0);
  const leaseTokenRef = useRef<string | null>(null);
  const ownerIdRef = useRef<string>(
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `editor-${Date.now()}`,
  );
  const missionProgressRef = useRef<MissionProgress | undefined>(undefined);
  const missionObjectivesRef = useRef<MissionObjective[]>([]);
  const missionGoalRef = useRef("");
  const hydratedRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [goal, setGoal] = useState("");
  const [running, setRunning] = useState(false);
  const [pendingInteraction, setPendingInteraction] = useState<PendingInteraction | null>(null);
  const [interactionText, setInteractionText] = useState("");
  const [coherenceLost, setCoherenceLost] = useState(false);
  const [mobileTab, setMobileTab] = useState<"chat" | "preview">("chat");
  const [applying, setApplying] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summaryView, setSummaryView] = useState<ConversationContextSummary | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversationsOpen, setConversationsOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [decomposing, setDecomposing] = useState(false);
  const [routing, setRouting] = useState(false);
  const decomposingRef = useRef(false);
  const executingRef = useRef(false);
  const [missionProgressView, setMissionProgressView] = useState<MissionProgress | undefined>();
  const [missionObjectivesView, setMissionObjectivesView] = useState<MissionObjective[]>([]);
  const [validationReport, setValidationReport] = useState<MissionValidationReport | null>(null);
  const [leaseView, setLeaseView] = useState<LeaseView>({ status: "free" });
  const [missionPending, setMissionPending] = useState<
    (MissionPendingInteraction & { assistantId: string }) | null
  >(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [revisions, setRevisions] = useState<RevisionSnapshot[]>([
    {
      id: "initial",
      label: "État initial",
      createdAt: new Date().toISOString(),
      values: cloneValues(initialParams),
      stateHash: "initial",
    },
  ]);
  const [currentRevisionId, setCurrentRevisionId] = useState("initial");

  const updateMessage = (
    id: string,
    patch: Partial<
      Pick<ChatMessage, "content" | "status" | "trace" | "revisionId" | "analysisContext">
    >,
  ): void => {
    setMessages((current) =>
      current.map((message) => (message.id === id ? { ...message, ...patch } : message)),
    );
  };

  const appendRequestEvent = (event: AgentLoopEvent): void => {
    const requestId = requestIdRef.current;
    if (requestId === null) return;
    setMessages((current) => {
      let target: string | null = null;
      for (const message of current) {
        if (message.role === "assistant" && message.requestId === requestId) target = message.id;
      }
      if (target === null) return current;
      return current.map((message) =>
        message.id === target ? { ...message, trace: [...(message.trace ?? []), event] } : message,
      );
    });
  };

  const addMessage = (
    role: ChatMessage["role"],
    content: string,
    options: { requestId?: string; trace?: AgentLoopEvent[] } = {},
  ): string => {
    const message = createMessage(role, content, options);
    setMessages((current) => [...current, message]);
    return message.id;
  };

  const showNotice = (text: string, tone: "success" | "error" = "success"): void => {
    setNotice({ text, tone });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3600);
  };

  const copyMessage = async (message: ChatMessage): Promise<void> => {
    if (message.content.trim() === "") return;
    try {
      await navigator.clipboard.writeText(message.content);
      showNotice("Message copié.");
    } catch {
      showNotice("Copie du message impossible.", "error");
    }
  };

  const objectiveMetadata = (
    key: string | undefined,
  ): { objectiveTitle?: string; objectiveGoal?: string } => {
    if (key === undefined) return {};
    const objective = missionObjectivesRef.current.find((entry) => entry.key === key);
    return objective === undefined
      ? {}
      : { objectiveTitle: objective.title, objectiveGoal: objective.goal };
  };

  const addRevision = (label: string, values: TemplateParamValues, stateHash: string): string => {
    const id = `revision-${Date.now()}`;
    setRevisions((current) => [
      ...current.slice(-19),
      {
        id,
        label: label.length > 80 ? `${label.slice(0, 77)}…` : label,
        createdAt: new Date().toISOString(),
        values: cloneValues(values),
        stateHash,
      },
    ]);
    setCurrentRevisionId(id);
    return id;
  };

  const createPreview = async (
    nextParams: TemplateParamValues,
    token: string | null,
    signal?: AbortSignal,
  ): Promise<{ token: string; revision: number }> => {
    const template =
      templateId === null || templateVersion === null
        ? undefined
        : `${templateId}@${templateVersion}`;
    const response = await fetchWithTimeout(
      `/api/links/${linkId}/preview-session`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surface,
          params: nextParams,
          ...(template === undefined ? {} : { template }),
          ...(token === null ? {} : { token }),
        }),
      },
      timeouts.executeMs,
      signal,
      "preview",
    );
    const checked = await requireOk(response, "preview");
    const json = (await checked.json()) as { token: string };
    const nextRevision = revisionRef.current + 1;
    revisionRef.current = nextRevision;
    setPreviewToken(json.token);
    setRevision(nextRevision);
    return { token: json.token, revision: nextRevision };
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: l’aperçu initial est créé une seule fois
  useEffect(() => {
    let cancelled = false;
    void createPreview(initialParams, null)
      .then(async ({ token }) => {
        if (cancelled) return;
        currentTokenRef.current = token;
        currentParamsRef.current = initialParams;
        try {
          const response = await fetch(`/api/links/${linkId}/agent-poc/session`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              surface,
              params: initialParams,
              ...(initialSessionId === null ? {} : { sessionId: initialSessionId, resume: true }),
            }),
          });
          if (!response.ok) throw new Error("Session agentique indisponible");
          const data = (await response.json()) as {
            session: { id: string; state: { agentPoc?: unknown } };
          };
          if (cancelled) return;
          sessionIdRef.current = data.session.id;
          setSessionId(data.session.id);
          const url = new URL(window.location.href);
          url.searchParams.set("surface", surface);
          url.searchParams.set("session", data.session.id);
          window.history.replaceState(null, "", url);
          const persisted = migrateAgentPocState(data.session.state.agentPoc);
          if (persisted !== null) {
            const conversation = persisted.conversation;
            const mission = activeMission(conversation);
            missionsRef.current = conversation.missions;
            {
              const restoredMessages = normalizePersistedMessages(
                conversation.messages as ChatMessage[],
              );
              setMessages(restoredMessages);
              requestIdRef.current =
                [...restoredMessages]
                  .reverse()
                  .find(
                    (message) => message.role === "assistant" && message.requestId !== undefined,
                  )?.requestId ?? null;
            }
            setRevisions(conversation.revisions as RevisionSnapshot[]);
            setCurrentRevisionId(conversation.currentRevisionId);
            currentParamsRef.current = conversation.acceptedValues;
            knowledgeRef.current = conversation.knowledge;
            summaryRef.current = conversation.summary ?? null;
            setSummaryView(conversation.summary ?? null);
            stateVersionRef.current = persisted.stateVersion;
            missionIdRef.current = mission?.id ?? null;
            setGoal("");
            missionGoalRef.current = mission?.goal ?? "";
            missionStatusRef.current = mission?.status ?? "active";
            missionAttemptsRef.current = mission?.budget.attemptsUsed ?? 0;
            missionElapsedMsRef.current = mission?.budget.elapsedMs ?? 0;
            missionStartedAtRef.current = mission?.budget.startedAt ?? new Date().toISOString();
            lastAttemptRef.current = mission?.lastAttempt ?? null;
            memoryRef.current = applyKnowledgeToMemory(
              mission?.memory ?? emptyAgentMemory(),
              knowledgeRef.current,
            );
            leaseRawRef.current = mission?.lease ?? null;
            if (mission?.lease !== undefined) {
              const expiry = Date.parse(mission.lease.expiresAt);
              setLeaseView({
                status:
                  expiry <= Date.now()
                    ? "expired"
                    : mission.lease.ownerId === ownerIdRef.current
                      ? "mine"
                      : "busy",
                ownerId: mission.lease.ownerId,
                expiresAt: mission.lease.expiresAt,
              });
            }
            missionProgressRef.current = mission?.missionProgress;
            missionObjectivesRef.current = mission?.missionObjectives ?? [];
            const pending = mission?.missionPending;
            if (
              pending !== null &&
              typeof pending === "object" &&
              pending !== undefined &&
              "assistantId" in pending
            ) {
              setMissionPending(pending as MissionPendingInteraction & { assistantId: string });
            }
            setMissionProgressView(mission?.missionProgress);
            setMissionObjectivesView(mission?.missionObjectives ?? []);
            await applyPreview(conversation.acceptedValues);
          }
        } catch (error) {
          console.error("Mission agentique indisponible", error);
        } finally {
          hydratedRef.current = true;
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setCoherenceLost(true);
          console.error("Préparation de l’aperçu impossible", error);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (messages.length === 0 && pendingInteraction === null && !running) return;
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pendingInteraction, running]);

  useEffect(() => {
    if (sessionId === null || !hydratedRef.current) return;
    const timer = window.setTimeout(() => {
      const currentRevision = revisions.find((entry) => entry.id === currentRevisionId);
      const now = new Date().toISOString();
      const missionId = missionIdRef.current ?? "legacy-mission";
      const previous = missionsRef.current.find((mission) => mission.id === missionId);
      const mission: AgentMissionSnapshot = {
        id: missionId,
        goal: missionGoalRef.current,
        constraints: previous?.constraints ?? [],
        status: missionStatusRef.current,
        lastAttempt: lastAttemptRef.current,
        interaction: pendingInteraction?.request ?? null,
        memory: memoryRef.current,
        budget: {
          attemptsUsed: missionAttemptsRef.current,
          startedAt: missionStartedAtRef.current,
          elapsedMs: missionElapsedMsRef.current,
          aiCallsUsed: 0,
        },
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
      };
      if (missionProgressRef.current !== undefined) {
        mission.missionProgress = missionProgressRef.current;
      }
      if (missionObjectivesRef.current.length > 0) {
        mission.missionObjectives = missionObjectivesRef.current;
      }
      if (missionPending !== null) mission.missionPending = missionPending;
      if (leaseRawRef.current !== null) mission.lease = leaseRawRef.current;
      if (previous?.previousMissionId !== undefined) {
        mission.previousMissionId = previous.previousMissionId;
      }
      const conversation = upsertMission(
        {
          version: 2,
          messages: normalizePersistedMessages(messages),
          acceptedValues: currentParamsRef.current,
          acceptedHash: currentRevision?.stateHash ?? null,
          currentRevisionId,
          revisions,
          knowledge: knowledgeRef.current,
          ...(summaryView === null ? {} : { summary: summaryView }),
          activeMissionId: missionId,
          missions: missionsRef.current,
        },
        mission,
      );
      missionsRef.current = conversation.missions;
      const state: AgentPocSessionState = {
        version: 2,
        stateVersion: stateVersionRef.current,
        conversation,
      };
      void fetch(`/api/links/${linkId}/agent-poc/session`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          expectedVersion: stateVersionRef.current,
          agentPoc: state,
        }),
      })
        .then(async (response) => {
          if (response.status === 409) {
            console.warn("Persistance refusée : état de mission obsolète");
            return;
          }
          if (!response.ok) throw new Error("Persistance impossible");
          const data = (await response.json()) as {
            session: { state: { agentPoc?: unknown } };
          };
          const saved = migrateAgentPocState(data.session.state.agentPoc);
          if (saved !== null) {
            stateVersionRef.current = saved.stateVersion;
            missionsRef.current = saved.conversation.missions;
          }
        })
        .catch((error: unknown) => {
          console.error("Persistance de la mission impossible", error);
        });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    sessionId,
    linkId,
    messages,
    revisions,
    currentRevisionId,
    pendingInteraction,
    missionPending,
    summaryView,
  ]);

  const waitForIframeLoad = async (previousCount: number, signal?: AbortSignal): Promise<void> => {
    for (let index = 0; index < 160; index += 1) {
      throwIfAborted(signal);
      if (iframeLoadRef.current > previousCount) return;
      await delay(100);
    }
    throw new Error("Le nouvel aperçu ne s’est pas chargé");
  };

  const waitForPreview = async (
    expectedToken?: string,
    expectedRevision?: number,
    signal?: AbortSignal,
  ): Promise<Document> => {
    for (let index = 0; index < 100; index += 1) {
      throwIfAborted(signal);
      const iframe = iframeRef.current;
      const href = iframe?.contentWindow?.location.href ?? "";
      const doc = iframe?.contentDocument;
      const tokenMatches =
        expectedToken === undefined ||
        href.includes(`preview=${encodeURIComponent(expectedToken)}`);
      const revisionMatches =
        expectedRevision === undefined || href.includes(`v=${expectedRevision}`);
      const loaded = doc !== null && doc !== undefined && doc.body !== null;
      if (loaded && tokenMatches && revisionMatches) {
        await delay(150);
        throwIfAborted(signal);
        return doc;
      }
      await delay(100);
    }
    throw new Error("L’aperçu n’est pas prêt");
  };

  const readRender = async (
    expectedToken?: string,
    expectedRevision?: number,
    signal?: AbortSignal,
  ): Promise<AgentRenderObservation> => {
    const doc = await waitForPreview(expectedToken, expectedRevision, signal);
    throwIfAborted(signal);
    const host = [...doc.querySelectorAll("*")].find((element) => element.shadowRoot !== null);
    const root: ParentNode = host?.shadowRoot ?? doc.body;
    const header = root.querySelector("header")?.innerText ?? "";
    const main = root.querySelector("main")?.innerText ?? doc.body?.innerText ?? "";
    return {
      revision: expectedRevision ?? revisionRef.current,
      text: `${header}\n${main}`.slice(0, 12_000),
      header,
      main,
    };
  };

  const applyPreview = async (
    values: TemplateParamValues,
    signal?: AbortSignal,
  ): Promise<{ token: string; render: AgentRenderObservation }> => {
    const previousLoad = iframeLoadRef.current;
    const token = currentTokenRef.current;
    const next = await createPreview(values, token, signal);
    await waitForIframeLoad(previousLoad, signal);
    const render = await readRender(next.token, next.revision, signal);
    currentTokenRef.current = next.token;
    return { token: next.token, render };
  };

  const applyConversationGlobally = async (): Promise<void> => {
    if (sessionIdRef.current === null || running || applying) return;
    if (
      !window.confirm(
        `Appliquer les paramètres de cette conversation au lien global pour la surface « ${surface} » ?\n\nLes aperçus de cette surface seront invalidés puis rafraîchis.`,
      )
    ) {
      return;
    }
    setApplying(true);
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: sessionIdRef.current, surface }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? "Application impossible");
      }
      await applyPreview(currentParamsRef.current);
      showNotice(`Modifications appliquées au lien global pour la surface « ${surface} ».`);
    } catch (error) {
      showNotice(
        error instanceof Error
          ? `Application impossible : ${error.message}`
          : "Application impossible.",
        "error",
      );
    } finally {
      setApplying(false);
    }
  };

  const resetTemplate = async (): Promise<void> => {
    if (
      !window.confirm(
        "Réinitialiser tous les paramètres du template aux valeurs par défaut ? Cette action annule aussi les modifications acceptées dans cette conversation.",
      )
    ) {
      return;
    }
    try {
      const response = await fetch(`/api/links/${linkId}/visual-template/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surface,
          ...(sessionIdRef.current === null ? {} : { sessionId: sessionIdRef.current }),
        }),
      });
      if (!response.ok) throw new Error("Réinitialisation impossible");
      window.location.reload();
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Réinitialisation impossible", "error");
    }
  };

  const deleteConversation = async (conversation: ConversationSummary): Promise<void> => {
    if (running) return;
    if (
      !window.confirm(
        `Supprimer définitivement « ${conversation.title} » ?\n\nTout l’historique, les missions, les révisions et les événements d’audit associés seront supprimés. Cette action est irréversible.`,
      )
    ) {
      return;
    }
    try {
      const response = await fetch(
        `/api/links/${linkId}/agent-poc/sessions/${encodeURIComponent(conversation.id)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? "Suppression impossible");
      }
      if (sessionIdRef.current === conversation.id) {
        await startNewConversation();
        setConversationsOpen(false);
      } else {
        showNotice("Conversation supprimée.");
        await loadConversations();
      }
    } catch (error) {
      showNotice(
        error instanceof Error
          ? `Suppression impossible : ${error.message}`
          : "Suppression impossible.",
        "error",
      );
    }
  };

  const applySessionPayload = async (session: {
    id: string;
    state: { agentPoc?: unknown };
  }): Promise<void> => {
    const persisted = migrateAgentPocState(session.state.agentPoc);
    if (persisted === null) return;
    const conversation = persisted.conversation;
    const mission = activeMission(conversation);
    candidateAppliedRef.current = false;
    setInteractionText("");
    sessionIdRef.current = session.id;
    setSessionId(session.id);
    missionsRef.current = conversation.missions;
    {
      const restoredMessages = normalizePersistedMessages(conversation.messages as ChatMessage[]);
      setMessages(restoredMessages);
      requestIdRef.current =
        [...restoredMessages]
          .reverse()
          .find((message) => message.role === "assistant" && message.requestId !== undefined)
          ?.requestId ?? null;
      analysisContextRef.current =
        [...restoredMessages].reverse().find((message) => message.analysisContext !== undefined)
          ?.analysisContext ?? null;
    }
    setRevisions(conversation.revisions as RevisionSnapshot[]);
    setCurrentRevisionId(conversation.currentRevisionId);
    currentParamsRef.current = conversation.acceptedValues;
    knowledgeRef.current = conversation.knowledge;
    summaryRef.current = conversation.summary ?? null;
    setSummaryView(conversation.summary ?? null);
    stateVersionRef.current = persisted.stateVersion;
    missionIdRef.current = mission?.id ?? null;
    setGoal("");
    missionGoalRef.current = mission?.goal ?? "";
    missionStatusRef.current = mission?.status ?? "active";
    missionAttemptsRef.current = mission?.budget.attemptsUsed ?? 0;
    missionElapsedMsRef.current = mission?.budget.elapsedMs ?? 0;
    missionStartedAtRef.current = mission?.budget.startedAt ?? new Date().toISOString();
    lastAttemptRef.current = mission?.lastAttempt ?? null;
    memoryRef.current = applyKnowledgeToMemory(
      mission?.memory ?? emptyAgentMemory(),
      knowledgeRef.current,
    );
    leaseRawRef.current = mission?.lease ?? null;
    if (mission?.lease !== undefined) {
      const expiry = Date.parse(mission.lease.expiresAt);
      setLeaseView({
        status:
          expiry <= Date.now()
            ? "expired"
            : mission.lease.ownerId === ownerIdRef.current
              ? "mine"
              : "busy",
        ownerId: mission.lease.ownerId,
        expiresAt: mission.lease.expiresAt,
      });
    } else {
      setLeaseView({ status: "free" });
    }
    missionProgressRef.current = mission?.missionProgress;
    missionObjectivesRef.current = mission?.missionObjectives ?? [];
    const pending = mission?.missionPending;
    if (
      pending !== null &&
      pending !== undefined &&
      typeof pending === "object" &&
      "assistantId" in pending
    ) {
      setMissionPending(pending as MissionPendingInteraction & { assistantId: string });
    } else {
      setMissionPending(null);
    }
    setMissionProgressView(mission?.missionProgress);
    setMissionObjectivesView(mission?.missionObjectives ?? []);
    setValidationReport(null);
    await applyPreview(conversation.acceptedValues);
    hydratedRef.current = true;
  };

  const loadConversations = async (): Promise<void> => {
    setConversationsOpen(true);
    setConversationsLoading(true);
    try {
      const response = await fetch(
        `/api/links/${linkId}/agent-poc/sessions?surface=${encodeURIComponent(surface)}`,
      );
      if (!response.ok) throw new Error("Conversations indisponibles");
      const data = (await response.json()) as { sessions: ConversationSummary[] };
      setConversations(data.sessions);
    } catch (error) {
      console.error("Chargement des conversations impossible", error);
      setConversations([]);
    } finally {
      setConversationsLoading(false);
    }
  };

  const copyConversationLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showNotice("Lien de cette conversation copié.");
    } catch (error) {
      console.error("Copie du lien impossible", error);
      showNotice("Copie du lien impossible.", "error");
    }
  };

  const openConversation = async (conversation: ConversationSummary): Promise<void> => {
    if (running) return;
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: conversation.id,
          resume: conversation.status === "archived",
          surface,
          params: currentParamsRef.current,
        }),
      });
      if (!response.ok) throw new Error("Ouverture de la conversation impossible");
      const data = (await response.json()) as {
        session: { id: string; state: { agentPoc?: unknown } };
      };
      await applySessionPayload(data.session);
      const url = new URL(window.location.href);
      url.searchParams.set("surface", surface);
      url.searchParams.set("session", data.session.id);
      window.history.replaceState(null, "", url);
      setConversationsOpen(false);
    } catch (error) {
      console.error("Ouverture de la conversation impossible", error);
    }
  };

  const observeValues = async (values: TemplateParamValues): Promise<AgentObservation> => {
    const render = await readRender(undefined, undefined, runAbortRef.current?.signal);
    return buildAgentObservation({ values, render });
  };

  const plan = async (input: {
    request: string;
    values: TemplateParamValues;
    observation: AgentObservation;
    lastAttempt: AgentAttempt | null;
    previousPlan: unknown;
    previousErrors: string[];
  }): Promise<AgentPlanOutcome> => {
    throwIfAborted(runAbortRef.current?.signal);
    const response = await fetchWithTimeout(
      `/api/links/${linkId}/agent-poc/plan`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request: input.request,
          params: input.values,
          surface,
          history: historyRef.current,
          observation: input.observation,
          ...(input.lastAttempt === null ? {} : { lastAttempt: input.lastAttempt }),
          memory: memoryRef.current,
          ...(input.previousPlan === null ? {} : { previousPlan: input.previousPlan }),
          previousErrors: input.previousErrors,
        }),
      },
      timeouts.planMs,
      runAbortRef.current?.signal,
      "thought",
    );
    const data = (await (await requireOk(response, "thought")).json()) as PlanResponse;
    if (data.usage !== undefined) {
      emit({
        phase: "thought",
        title: "Consommation IA · planification",
        ...(data.contextHash === undefined ? {} : { detail: data.contextHash }),
        status: "success",
        tokensIn: data.usage.promptTokens,
        tokensOut: data.usage.completionTokens,
      });
    }
    if (data.status === "planned") {
      const sharedWarnings = data.warnings.filter((warning) =>
        warning.startsWith("SHARED_MUTATION:"),
      );
      if (sharedWarnings.length > 0) {
        let message = sharedWarnings.join("\n");
        try {
          const confirmResponse = await fetch(`/api/links/${linkId}/agent-poc/confirm-shared`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ request: input.request, warnings: sharedWarnings }),
            ...(runAbortRef.current?.signal === undefined
              ? {}
              : { signal: runAbortRef.current.signal }),
          });
          if (confirmResponse.ok) {
            const confirmData = (await confirmResponse.json()) as { message?: string };
            if (typeof confirmData.message === "string" && confirmData.message !== "") {
              message = confirmData.message;
            }
          }
        } catch {
          // Keep raw warning fallback.
        }
        if (!window.confirm(message)) {
          return {
            status: "rejected",
            errors: ["Modification annulée : collection partagée non confirmée."],
            warnings: data.warnings,
            rawPlan: data.planRaw,
            attempts: data.attempts,
          };
        }
      }
      return {
        status: "planned",
        rawPlan: data.planRaw,
        warnings: data.warnings,
        attempts: data.attempts,
      };
    }
    if (data.status === "clarification" || data.status === "noop") {
      return {
        status: data.status,
        message: data.clarification ?? data.warnings.join(" ; ") ?? "",
        rawPlan: data.planRaw,
        warnings: data.warnings,
        attempts: data.attempts,
      };
    }
    return {
      status: "rejected",
      errors: data.errors,
      warnings: data.warnings,
      rawPlan: data.planRaw,
      attempts: data.attempts,
    };
  };

  const execute = async (input: {
    values: TemplateParamValues;
    rawPlan: unknown;
  }): Promise<AgentExecutionOutcome> => {
    throwIfAborted(runAbortRef.current?.signal);
    const response = await fetchWithTimeout(
      `/api/links/${linkId}/agent-poc/execute`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: input.rawPlan,
          params: input.values,
          surface,
          request: activeRequestRef.current,
        }),
      },
      timeouts.executeMs,
      runAbortRef.current?.signal,
      "action",
    );
    return (await (await requireOk(response, "action")).json()) as ExecuteResponse;
  };

  const verify = async (input: {
    goal: string;
    observation: AgentObservation;
    execution: AgentExecutionOutcome;
    context?: unknown;
  }): Promise<AgentVerifyOutcome> => {
    throwIfAborted(runAbortRef.current?.signal);
    const response = await fetchWithTimeout(
      `/api/links/${linkId}/agent-poc/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: input.goal,
          observation: input.observation,
          execution: input.execution,
          context: input.context,
        }),
      },
      timeouts.verifyMs,
      runAbortRef.current?.signal,
      "observation",
    );
    return (await (await requireOk(response, "observation")).json()) as AgentVerifyOutcome;
  };

  const emit = (event: AgentLoopEvent): void => {
    const enriched: AgentLoopEvent = {
      ...event,
      at: event.at ?? new Date().toISOString(),
      ...((event.requestId ?? requestIdRef.current)
        ? { requestId: event.requestId ?? requestIdRef.current ?? undefined }
        : {}),
      ...((event.missionId ?? missionIdRef.current)
        ? { missionId: event.missionId ?? missionIdRef.current ?? undefined }
        : {}),
      ...((event.contextHash ?? analysisContextRef.current?.contextHash)
        ? { contextHash: event.contextHash ?? analysisContextRef.current?.contextHash }
        : {}),
    };
    traceRef.current.push(enriched);
    const assistantId = activeAssistantRef.current;
    if (assistantId === null) return;
    setMessages((current) =>
      current.map((message) =>
        message.id === assistantId
          ? {
              ...message,
              status:
                event.status === "error"
                  ? "error"
                  : event.status === "warning"
                    ? "warning"
                    : (message.status ?? "running"),
              trace: [...(message.trace ?? []), enriched],
            }
          : message,
      ),
    );
  };

  const explainFailure = async (
    request: string,
    result: { reason: string; lastAttempt: AgentAttempt | null; observation: AgentObservation },
    trace: AgentLoopEvent[],
    signal?: AbortSignal,
    failureReport?: MissionFailureReport | null,
  ): Promise<{
    message: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
  } | null> => {
    const failedState = missionProgressRef.current?.objectives.find(
      (objective) => objective.status === "failed" || objective.status === "blocked",
    );
    const failedObjective = missionObjectivesRef.current.find(
      (objective) => objective.key === failedState?.key,
    );
    const evidenceChanges = trace.flatMap((event) => event.changes ?? []).slice(-20);
    let previewEvidence: AgentRenderEvidence | null = null;
    const previewDocument = iframeRef.current?.contentDocument ?? null;
    if (evidenceChanges.length > 0 && previewDocument !== null) {
      try {
        const source = createBrowserPreviewDomSource(previewDocument, { maxNodes: 2500 });
        const result = searchPreviewEvidence(source, evidenceChanges);
        previewEvidence = {
          confidence: result.confidence,
          candidates: result.candidates.slice(0, 8).map((candidate) => ({
            path: candidate.node.path,
            tag: candidate.node.tag,
            id: candidate.node.id,
            text: candidate.node.text.slice(0, 500),
            attributes: candidate.node.attributes,
            styles: candidate.node.styles,
            parentPath: candidate.node.parentPath,
            score: candidate.score,
            reasons: candidate.reasons,
          })),
        };
      } catch {
        previewEvidence = null;
      }
    }
    try {
      const response = await fetchWithTimeout(
        `/api/links/${linkId}/agent-poc/explain`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            request,
            reason: result.reason,
            trace,
            attempt: result.lastAttempt,
            observation: result.observation,
            params: currentParamsRef.current,
            history: historyRef.current,
            surface,
            context: {
              objective: failedObjective ?? null,
              objectiveState: failedState ?? null,
              missionProgress: missionProgressRef.current ?? null,
              analysisContext: analysisContextRef.current,
              previewEvidence,
              failureReport: failureReport ?? null,
            },
          }),
        },
        timeouts.explainMs,
        signal,
        "observation",
      );
      if (!response.ok) return null;
      const json = (await response.json()) as {
        message?: unknown;
        usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
      };
      return typeof json.message === "string" && json.message.trim() !== ""
        ? {
            message: json.message.trim(),
            ...(json.usage === undefined ? {} : { usage: json.usage }),
          }
        : null;
    } catch {
      return null;
    }
  };

  const restoreAccepted = async (): Promise<boolean> => {
    try {
      const restored = await applyPreview(currentParamsRef.current);
      buildAgentObservation({ values: currentParamsRef.current, render: restored.render });
      candidateAppliedRef.current = false;
      return true;
    } catch (error) {
      setCoherenceLost(true);
      console.error("Restauration de l’aperçu impossible", error);
      return false;
    }
  };

  const decomposeCurrentMission = async (): Promise<void> => {
    if (decomposingRef.current || running || decomposing || coherenceLost) return;
    const missionGoal = missionGoalRef.current.trim() || goal.trim();
    if (missionGoal === "") {
      addMessage(
        "assistant",
        "Décrivez d’abord la mission dans le champ de saisie, puis cliquez sur Décomposer.",
      );
      return;
    }
    decomposingRef.current = true;
    setDecomposing(true);
    const requestId =
      requestIdRef.current ??
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `request-${Date.now()}`);
    requestIdRef.current = requestId;
    const decompositionMessageId = addMessage(
      "assistant",
      "Je décompose la mission en objectifs…",
      {
        requestId,
        trace: [
          {
            phase: "decision",
            title: "Décomposition de la mission",
            status: "running",
          },
        ],
      },
    );
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/decompose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: missionGoal,
          constraints: [],
          params: currentParamsRef.current,
          sessionId: sessionIdRef.current,
          surface,
          history: historyRef.current,
          memory: memoryRef.current,
        }),
      });
      if (!response.ok) throw new Error("Décomposition impossible");
      const data = (await response.json()) as {
        decomposition: { objectives: MissionObjective[] };
        missionProgress: MissionProgress;
        analysisContext?: TemplateAnalysisContext;
        analysisSummary?: {
          parameters: number;
          collections: number;
          skills: number;
          contextHash: string;
        };
        usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
      };
      missionGoalRef.current = missionGoal;
      analysisContextRef.current = data.analysisContext ?? null;
      missionObjectivesRef.current = data.decomposition.objectives;
      missionProgressRef.current = data.missionProgress;
      setMissionObjectivesView(data.decomposition.objectives);
      setMissionProgressView(data.missionProgress);
      setValidationReport(null);
      updateMessage(decompositionMessageId, {
        content:
          "J’ai découpé la mission en objectifs. Consulte-les dans l’arbre de traitement avant de lancer les exécutions.",
        status: "success",
        trace: [
          {
            phase: "decision",
            title: "Décomposition de la mission",
            detail:
              data.analysisSummary === undefined
                ? `${data.decomposition.objectives.length} objectif(s)`
                : `${data.decomposition.objectives.length} objectif(s) · ${data.analysisSummary.parameters} paramètre(s) · ${data.analysisSummary.collections} collection(s) · ${data.analysisSummary.skills} skill(s)`,
            status: "success",
            ...(data.usage === undefined
              ? {}
              : {
                  tokensIn: data.usage.promptTokens,
                  tokensOut: data.usage.completionTokens,
                }),
          },
        ],
        ...(data.analysisContext === undefined ? {} : { analysisContext: data.analysisContext }),
      });
    } catch (error) {
      addMessage(
        "assistant",
        formatMissionFailureReport(
          buildStandaloneFailureReport({
            cause: "decomposition",
            reason: error instanceof Error ? error.message : "Décomposition impossible.",
          }),
        ),
      );
    } finally {
      decomposingRef.current = false;
      setDecomposing(false);
    }
  };

  const validateCurrentMission = async (): Promise<void> => {
    if (running || decomposing || coherenceLost || sessionIdRef.current === null) return;
    appendRequestEvent({
      phase: "decision",
      title: "Validation globale",
      status: "running",
    });
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          surface,
          inconsistent: coherenceLost,
          verificationAvailable: true,
        }),
      });
      if (!response.ok) throw new Error("Validation impossible");
      const data = (await response.json()) as { report: MissionValidationReport };
      setValidationReport(data.report);
      appendRequestEvent({
        phase: "decision",
        title: "Validation globale",
        detail: data.report.status,
        status:
          data.report.status === "validated"
            ? "success"
            : data.report.status === "failed"
              ? "error"
              : "warning",
      });
    } catch (error) {
      appendRequestEvent({
        phase: "decision",
        title: "Validation globale échouée",
        ...(error instanceof Error ? { detail: error.message } : {}),
        status: "error",
      });
      addMessage(
        "assistant",
        formatMissionFailureReport(
          buildStandaloneFailureReport({
            cause: "validation",
            reason: error instanceof Error ? error.message : "Validation impossible.",
          }),
        ),
      );
    }
  };

  const ensureConversationSummary = async (): Promise<void> => {
    if (!shouldSummarizeConversation(messages)) return;
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/summarize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: conversationMessagesToSummarize(messages),
          previousSummary: summaryRef.current,
        }),
      });
      if (!response.ok) return;
      const data = (await response.json()) as { summary?: ConversationContextSummary };
      if (data.summary !== undefined) {
        summaryRef.current = data.summary;
        setSummaryView(data.summary);
      }
    } catch {
      // Keep raw history if summarization fails.
    }
  };

  const compressConversationContext = async (): Promise<void> => {
    if (summarizing || messages.length <= 20) return;
    setSummarizing(true);
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/summarize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: conversationMessagesToSummarize(messages),
          previousSummary: summaryRef.current,
        }),
      });
      if (!response.ok) throw new Error("Compression impossible");
      const data = (await response.json()) as { summary?: ConversationContextSummary };
      if (data.summary === undefined) throw new Error("Résumé vide");
      summaryRef.current = data.summary;
      setSummaryView(data.summary);
      showNotice("Contexte conversationnel compressé.");
    } catch (error) {
      showNotice(
        error instanceof Error
          ? `Compression impossible : ${error.message}`
          : "Compression impossible.",
        "error",
      );
    } finally {
      setSummarizing(false);
    }
  };

  const handleUserTurn = async (): Promise<void> => {
    const request = goal.trim();
    if (running || routing || decomposing || coherenceLost || request === "") return;
    const requestId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `request-${Date.now()}`;
    requestIdRef.current = requestId;
    await ensureConversationSummary();
    const history = conversationHistory(messages, summaryRef.current);
    setGoal("");
    setRouting(true);
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request,
          history,
          missionStatus: missionStatusRef.current,
          pendingInteraction: pendingInteraction?.request ?? null,
          lastAttempt: lastAttemptRef.current,
          memory: memoryRef.current,
        }),
      });
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
        };
        throw new Error(
          errorBody.message ?? errorBody.error ?? "Routage conversationnel impossible",
        );
      }
      const data = (await response.json()) as {
        decision: { mode: "answer" | "analyze" | "execute" };
        message: string | null;
      };
      if (data.decision.mode === "answer" || data.decision.mode === "analyze") {
        addMessage("user", request, { requestId });
        addMessage("assistant", data.message ?? "Je n’ai pas de réponse.", {
          requestId,
          trace: [
            {
              phase: "decision",
              title: `Routage : ${data.decision.mode}`,
              status: "success",
            },
          ],
        });
        return;
      }
      const progress = missionProgressRef.current;
      const hasFailedObjective =
        progress?.objectives.some(
          (objective) => objective.status === "failed" || objective.status === "blocked",
        ) ?? false;
      const effectiveMissionStatus =
        missionStatusRef.current === "active" &&
        hasFailedObjective &&
        (progress?.activeObjectiveId ?? null) === null
          ? ("paused" as const)
          : missionStatusRef.current;
      const action = decideTurnAction({
        mode: data.decision.mode,
        missionStatus: effectiveMissionStatus,
        hasInteraction: pendingInteraction !== null,
      });
      if (action === "start_mission") {
        await startNewMission();
        missionGoalRef.current = request;
        missionStatusRef.current = "active";
      } else if (action === "answer_interaction") {
        showNotice(
          "Réponds à la validation en attente avant d’envoyer une nouvelle demande.",
          "error",
        );
        return;
      }
      addMessage("user", request, { requestId });
      if (missionGoalRef.current.trim() === "") missionGoalRef.current = request;
      if (missionObjectivesRef.current.length === 0) {
        await decomposeCurrentMission();
      }
      await executeMission();
    } catch (error) {
      addMessage(
        "assistant",
        formatMissionFailureReport(
          buildStandaloneFailureReport({
            cause: "routing",
            reason: error instanceof Error ? error.message : "Routage impossible.",
          }),
        ),
      );
    } finally {
      setRouting(false);
    }
  };

  const leaseRequest = async (
    action: "acquire" | "renew" | "release" | "check",
    leaseIdOverride?: string,
  ): Promise<{
    ok: boolean;
    held?: boolean | undefined;
    lease?:
      | { leaseId?: string; ownerId: string; acquiredAt?: string; expiresAt: string }
      | null
      | undefined;
    status?: "busy" | "lost";
  }> => {
    if (sessionIdRef.current === null) return { ok: false };
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/session/lease`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          ownerId: ownerIdRef.current,
          leaseId: leaseIdOverride ?? leaseTokenRef.current ?? undefined,
          action,
          ttlMs: LEASE_TTL_MS,
        }),
      });
      if (response.status === 409) {
        const data = (await response.json().catch(() => ({}))) as {
          lease?:
            | { leaseId?: string; ownerId: string; acquiredAt?: string; expiresAt: string }
            | null
            | undefined;
        };
        const lease = data.lease ?? null;
        setLeaseView({
          status: lease === null ? "lost" : "busy",
          ...(lease === null ? {} : { ownerId: lease.ownerId, expiresAt: lease.expiresAt }),
        });
        appendRequestEvent({
          phase: "observation",
          title: lease === null ? "Lease perdu" : "Lease occupé",
          ...(lease === null
            ? {}
            : { detail: `Expire à ${new Date(lease.expiresAt).toLocaleTimeString()}` }),
          status: "error",
        });
        return { ok: false, lease, status: lease === null ? "lost" : "busy" };
      }
      if (!response.ok) return { ok: false };
      const data = (await response.json()) as {
        held?: boolean;
        lease?:
          | { leaseId?: string; ownerId: string; acquiredAt?: string; expiresAt: string }
          | null
          | undefined;
        stateVersion?: number;
      };
      if (data.stateVersion !== undefined) stateVersionRef.current = data.stateVersion;
      if (action === "acquire" && data.lease !== null && data.lease !== undefined) {
        if (data.lease.leaseId !== undefined) {
          leaseTokenRef.current = data.lease.leaseId;
        }
        leaseRawRef.current = {
          leaseId: data.lease.leaseId ?? "",
          ownerId: data.lease.ownerId,
          acquiredAt: data.lease.acquiredAt ?? new Date().toISOString(),
          expiresAt: data.lease.expiresAt,
        };
        setLeaseView({
          status: "mine",
          ownerId: data.lease.ownerId,
          expiresAt: data.lease.expiresAt,
        });
        appendRequestEvent({
          phase: "decision",
          title: "Lease acquis",
          detail: `Expire à ${new Date(data.lease.expiresAt).toLocaleTimeString()}`,
          status: "success",
        });
      } else if (action === "release") {
        leaseTokenRef.current = null;
        leaseRawRef.current = null;
        setLeaseView({ status: "free" });
        appendRequestEvent({ phase: "decision", title: "Lease libéré", status: "success" });
      } else if (action === "check") {
        if (data.held !== true) {
          leaseTokenRef.current = null;
          leaseRawRef.current = null;
        } else if (data.lease !== null && data.lease !== undefined) {
          leaseRawRef.current = {
            leaseId: data.lease.leaseId ?? leaseTokenRef.current ?? "",
            ownerId: data.lease.ownerId,
            acquiredAt:
              data.lease.acquiredAt ?? leaseRawRef.current?.acquiredAt ?? new Date().toISOString(),
            expiresAt: data.lease.expiresAt,
          };
        }
        setLeaseView({
          status: data.held === true ? "mine" : "expired",
          ...(data.lease === null || data.lease === undefined
            ? {}
            : { ownerId: data.lease.ownerId, expiresAt: data.lease.expiresAt }),
        });
      } else if (data.lease !== undefined && data.lease !== null) {
        if (data.lease.leaseId !== undefined) {
          leaseTokenRef.current = data.lease.leaseId;
        }
        leaseRawRef.current = {
          leaseId: data.lease.leaseId ?? leaseTokenRef.current ?? "",
          ownerId: data.lease.ownerId,
          acquiredAt: data.lease.acquiredAt ?? new Date().toISOString(),
          expiresAt: data.lease.expiresAt,
        };
        setLeaseView({
          status: "mine",
          ownerId: data.lease.ownerId,
          expiresAt: data.lease.expiresAt,
        });
      }
      return { ok: true, held: data.held, lease: data.lease };
    } catch {
      return { ok: false };
    }
  };

  const releaseLease = async (): Promise<void> => {
    if (leaseView.status !== "mine" || leaseTokenRef.current === null) return;
    const result = await leaseRequest("release", leaseTokenRef.current);
    if (!result.ok) {
      showNotice(
        "Impossible de libérer le lease : une autre exécution le détient peut-être déjà.",
        "error",
      );
    }
  };

  const executeMission = async (): Promise<void> => {
    if (executingRef.current || running || decomposing || coherenceLost) return;
    executingRef.current = true;
    const progress = missionProgressRef.current;
    const objectives = missionObjectivesRef.current;
    if (progress === undefined || objectives.length === 0) {
      executingRef.current = false;
      return;
    }
    const acquired = await leaseRequest("acquire");
    const runLeaseId = acquired.lease?.leaseId;
    if (!acquired.ok || runLeaseId === undefined) {
      executingRef.current = false;
      const expiresAt = acquired.lease?.expiresAt;
      showNotice(
        expiresAt === undefined
          ? "Impossible d’acquérir l’exécution de la mission. Réessaie après rechargement."
          : `Cette mission est déjà en cours d’exécution. Réessaie après ${new Date(expiresAt).toLocaleTimeString()}.`,
        "error",
      );
      return;
    }
    setRunning(true);
    setMissionPending(null);
    const requestId =
      requestIdRef.current ??
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `request-${Date.now()}`);
    requestIdRef.current = requestId;
    const controller = new AbortController();
    runAbortRef.current = controller;
    cancelRequestedRef.current = false;
    const renewTimer = window.setInterval(() => {
      void leaseRequest("renew", runLeaseId);
    }, LEASE_RENEW_MS);
    const assistant = createMessage("assistant", "", {
      status: "running",
      trace: [
        {
          phase: "decision",
          title: "Routage : execute",
          status: "success",
        },
        {
          phase: "decision",
          title: "Mission démarrée",
          detail: missionGoalRef.current,
          status: "running",
        },
      ],
      requestId,
    });
    activeAssistantRef.current = assistant.id;
    addMessage("user", "Exécuter les objectifs de la mission.", { requestId });
    setMessages((current) => [...current, assistant]);
    traceRef.current = [...(assistant.trace ?? [])];
    missionStatusRef.current = "active";
    try {
      const result = await runMission(
        {
          missionId: sessionIdRef.current ?? "session",
          goal: missionGoalRef.current,
          constraints: [],
          values: currentParamsRef.current,
          observation: await observeValues(currentParamsRef.current),
          memory: memoryRef.current,
          progress,
          objectives,
          history: historyRef.current,
          budget: {
            maxAttempts: Math.max(MISSION_MAX_ATTEMPTS, objectives.length * 4),
            maxDurationMs: timeouts.missionMs,
            attemptsUsed: missionAttemptsRef.current,
            elapsedMs: missionElapsedMsRef.current,
            aiCallsUsed: 0,
          },
        },
        {
          runObjective: async (input) => {
            const goalContract = objectiveExecutionGoal(input.objective, input.dependencyHandoffs);
            activeRequestRef.current = goalContract;
            return runAgentLoop({
              goal: goalContract,
              objectiveType: input.objective.type ?? "mutation",
              objectiveScope: input.objective.scope,
              verificationEnabled: (input.objective.type ?? "mutation") !== "audit",
              values: input.values,
              initialAttempts: 0,
              maxAttempts: input.attemptsLimit,
              maxDurationMs: input.durationLimitMs,
              memory: input.memory,
              ports: {
                initialObservation: async () => input.observation,
                plan,
                execute,
                observeCandidate: async (candidateValues) => {
                  candidateAppliedRef.current = true;
                  const applied = await applyPreview(candidateValues);
                  return buildAgentObservation({ values: candidateValues, render: applied.render });
                },
                restore: async (restoredValues) => {
                  const restored = await applyPreview(restoredValues);
                  candidateAppliedRef.current = false;
                  return buildAgentObservation({ values: restoredValues, render: restored.render });
                },
                verify: async (verifyInput) => {
                  emit({
                    phase: "observation",
                    title: "Vérification sémantique",
                    status: "running",
                    objectiveKey: input.objective.key,
                    objectiveTitle: input.objective.title,
                    objectiveGoal: input.objective.goal,
                  });
                  try {
                    const verifyStartedAt = Date.now();
                    const changes = diffTemplateValues(input.values, verifyInput.execution.values);
                    let renderEvidence: AgentRenderEvidence | null = null;
                    const previewDocument = iframeRef.current?.contentDocument ?? null;
                    if (changes.length > 0 && previewDocument !== null) {
                      try {
                        const source = createBrowserPreviewDomSource(previewDocument, {
                          maxNodes: 2500,
                        });
                        const result = searchPreviewEvidence(source, changes);
                        renderEvidence = {
                          confidence: result.confidence,
                          candidates: result.candidates.slice(0, 8).map((candidate) => ({
                            path: candidate.node.path,
                            tag: candidate.node.tag,
                            id: candidate.node.id,
                            text: candidate.node.text.slice(0, 500),
                            attributes: candidate.node.attributes,
                            styles: candidate.node.styles,
                            parentPath: candidate.node.parentPath,
                            score: candidate.score,
                            reasons: candidate.reasons,
                          })),
                        };
                        emit({
                          phase: "observation",
                          title: "Preuves DOM",
                          detail: `${result.confidence} · ${renderEvidence.candidates.length} candidat(s)`,
                          status:
                            result.confidence === "verified"
                              ? "success"
                              : result.confidence === "ambiguous"
                                ? "warning"
                                : "running",
                          renderEvidence,
                        });
                      } catch {
                        renderEvidence = null;
                      }
                    }
                    const outcome = await verify({
                      ...verifyInput,
                      context: {
                        objective: input.objective,
                        baseValues: input.values,
                        candidateValues: verifyInput.execution.values,
                        baseHash: input.observation.stateHash,
                        candidateHash: verifyInput.observation.stateHash,
                        changes,
                        renderEvidence,
                        scope: input.objective.scope ?? null,
                        acceptanceCriteria: input.objective.acceptanceCriteria,
                        evidence: input.objective.evidence,
                      },
                    });
                    emit({
                      phase: "decision",
                      title: outcome.satisfied
                        ? "Vérification satisfaite"
                        : "Vérification non satisfaite",
                      ...(outcome.reason || outcome.missing
                        ? { detail: outcome.reason || outcome.missing }
                        : {}),
                      status: outcome.satisfied ? "success" : "warning",
                      durationMs: Date.now() - verifyStartedAt,
                      ...(outcome.usage === undefined
                        ? {}
                        : {
                            tokensIn: outcome.usage.promptTokens,
                            tokensOut: outcome.usage.completionTokens,
                          }),
                      objectiveKey: input.objective.key,
                      objectiveTitle: input.objective.title,
                      objectiveGoal: input.objective.goal,
                    });
                    return outcome;
                  } catch (error) {
                    emit({
                      phase: "observation",
                      title: "Vérification indisponible",
                      ...(error instanceof Error ? { detail: error.message } : {}),
                      status: "error",
                      objectiveKey: input.objective.key,
                      objectiveTitle: input.objective.title,
                      objectiveGoal: input.objective.goal,
                    });
                    throw error;
                  }
                },
                emit: (event) =>
                  emit({
                    ...event,
                    objectiveKey: input.objective.key,
                    objectiveTitle: input.objective.title,
                    objectiveGoal: input.objective.goal,
                  }),
              },
            });
          },
          checkpoint: async ({ objective, result }) => {
            if (result.status !== "success") {
              emit({
                phase: "decision",
                title: "Checkpoint refusé",
                detail: "La tentative n’a pas abouti à un succès.",
                status: "error",
                objectiveKey: objective.key,
                objectiveTitle: objective.title,
                objectiveGoal: objective.goal,
              });
              throw new Error("Checkpoint sans succès.");
            }
            const lease = await leaseRequest("check", runLeaseId);
            if (lease.ok !== true || lease.held !== true) {
              emit({
                phase: "decision",
                title: "Checkpoint refusé",
                detail: "Lease de mission perdu.",
                status: "error",
                objectiveKey: objective.key,
                objectiveTitle: objective.title,
                objectiveGoal: objective.goal,
              });
              throw new Error("Lease de mission perdu.");
            }
            const evidence = [
              {
                kind: "state" as const,
                description: "État candidat validé.",
                stateHash: result.observation.stateHash,
              },
            ];
            const evidenceErrors = validateObjectiveEvidence(objective, evidence);
            if (evidenceErrors.length > 0) {
              const detail = evidenceErrors.map((error) => error.message).join(" ; ");
              emit({
                phase: "decision",
                title: "Checkpoint refusé",
                detail,
                status: "error",
                objectiveKey: objective.key,
                objectiveTitle: objective.title,
                objectiveGoal: objective.goal,
              });
              throw new Error(detail);
            }
            const revisionId = addRevision(
              objective.title,
              result.values,
              result.observation.stateHash,
            );
            const checkpoint: MissionCheckpoint = {
              missionId: sessionIdRef.current ?? "session",
              objectiveKey: objective.key,
              revisionId,
              stateHash: result.observation.stateHash,
              evidence: [
                {
                  kind: "state",
                  description: `Révision ${revisionId}`,
                  revisionId,
                  stateHash: result.observation.stateHash,
                },
              ],
            };
            const checkpointErrors = validateMissionCheckpoint(checkpoint, objective);
            if (checkpointErrors.length > 0) {
              const detail = checkpointErrors.map((error) => error.message).join(" ; ");
              emit({
                phase: "decision",
                title: "Checkpoint refusé",
                detail,
                status: "error",
                objectiveKey: objective.key,
                objectiveTitle: objective.title,
                objectiveGoal: objective.goal,
              });
              throw new Error(detail);
            }
            currentParamsRef.current = result.values;
            if (activeAssistantRef.current !== null) {
              updateMessage(activeAssistantRef.current, { revisionId });
            }
            emit({
              phase: "decision",
              title: "Checkpoint enregistré",
              detail: `Révision ${revisionId} · état ${result.observation.stateHash}`,
              status: "success",
              objectiveKey: objective.key,
              objectiveTitle: objective.title,
              objectiveGoal: objective.goal,
            });
            return checkpoint;
          },
          observe: async () => observeValues(currentParamsRef.current),
          emit: (event) => {
            if (event.type === "objective_started") {
              emit({
                phase: "decision",
                title: "Objectif démarré",
                status: "running",
                ...(event.objectiveKey === undefined
                  ? {}
                  : {
                      detail: event.objectiveKey,
                      objectiveKey: event.objectiveKey,
                      ...objectiveMetadata(event.objectiveKey),
                    }),
              });
            } else if (event.type === "objective_satisfied") {
              emit({
                phase: "decision",
                title: "Objectif satisfait",
                status: "success",
                ...(event.objectiveKey === undefined
                  ? {}
                  : {
                      detail: event.objectiveKey,
                      objectiveKey: event.objectiveKey,
                      ...objectiveMetadata(event.objectiveKey),
                    }),
              });
            } else if (event.type === "objective_blocked") {
              const blocked = missionProgressRef.current?.objectives.find(
                (objective) => objective.key === event.objectiveKey,
              );
              emit({
                phase: "decision",
                title: "Objectif bloqué",
                ...(blocked?.blockedReason === undefined && blocked?.lastError === undefined
                  ? {}
                  : { detail: blocked.blockedReason ?? blocked.lastError }),
                status: "error",
                ...(event.objectiveKey === undefined
                  ? {}
                  : {
                      objectiveKey: event.objectiveKey,
                      ...objectiveMetadata(event.objectiveKey),
                    }),
              });
            } else if (event.type === "mission_finished") {
              emit({
                phase: "decision",
                title: "Mission terminée",
                ...(event.detail === undefined ? {} : { detail: event.detail }),
                status: event.detail === "completed" ? "success" : "warning",
              });
            }
          },
          saveProgress: async (nextProgress, budget) => {
            const lease = await leaseRequest("check", runLeaseId);
            if (lease.ok !== true || lease.held !== true) {
              throw new Error("Lease de mission perdu.");
            }
            missionProgressRef.current = nextProgress;
            setMissionProgressView(nextProgress);
            missionAttemptsRef.current = budget.attemptsUsed;
            missionElapsedMsRef.current = budget.elapsedMs;
            missionStatusRef.current = "active";
          },
        },
      );
      if (result.status === "waiting_user" && result.pending !== undefined) {
        missionStatusRef.current = "waiting_user";
        setMissionProgressView(result.progress);
        missionProgressRef.current = result.progress;
        setMissionPending({ ...result.pending, assistantId: assistant.id });
        const pendingObjective = missionObjectivesRef.current.find(
          (objective) => objective.key === result.pending?.objectiveKey,
        );
        const options = result.pending?.interaction.options
          .map((option) => `- ${option.label}`)
          .join("\n");
        updateMessage(assistant.id, {
          content: [
            `Mission suspendue sur « ${pendingObjective?.title ?? result.pending?.objectiveKey ?? "un objectif"} ».`,
            result.pending?.interaction.question ??
              "Une validation ou une précision est nécessaire.",
            options === undefined || options === "" ? "" : `Options :\n${options}`,
          ]
            .filter((line) => line !== "")
            .join("\n\n"),
          status: "warning",
        });
        return;
      }
      if (!traceRef.current.some((entry) => entry.title === "Mission terminée")) {
        emit({
          phase: "decision",
          title: "Mission terminée",
          ...(result.reason === undefined ? {} : { detail: result.reason }),
          status: result.status === "completed" ? "success" : "warning",
        });
      }
      const count = result.progress.objectives.filter((o) => o.status === "satisfied").length;
      const accepted = result.progress.objectives.filter(
        (o) => o.status === "accepted_with_gaps",
      ).length;
      const waiting = result.progress.objectives.filter(
        (o) => o.status === "pending" || o.status === "running",
      ).length;
      const finalMessage =
        result.status === "completed"
          ? `Exécution terminée : ${count} objectif(s) satisfait(s), ${accepted} avec écarts acceptés, ${waiting} en attente. Vérifie le résultat dans l’aperçu, puis clique sur Valider pour confirmer.`
          : result.status === "waiting_user"
            ? "Mission suspendue : une précision ou une validation est nécessaire."
            : `Mission arrêtée : ${result.reason ?? "un objectif n’a pas pu être exécuté."}`;
      if (result.status === "inconsistent") {
        setCoherenceLost(true);
      }
      missionStatusRef.current =
        result.status === "completed"
          ? "completed"
          : result.status === "inconsistent"
            ? "paused"
            : "paused";
      if (result.status === "completed") {
        knowledgeRef.current = promoteMissionKnowledge(
          knowledgeRef.current,
          memoryRef.current,
          missionIdRef.current ?? "legacy-mission",
        );
      }
      setMissionProgressView(result.progress);
      missionProgressRef.current = result.progress;
      missionAttemptsRef.current = result.budget.attemptsUsed;
      missionElapsedMsRef.current = result.budget.elapsedMs;
      updateMessage(assistant.id, {
        content: finalMessage,
        status:
          result.status === "completed"
            ? "success"
            : result.status === "inconsistent"
              ? "error"
              : "warning",
      });
    } catch (error) {
      if (cancelRequestedRef.current || controller.signal.aborted) {
        const currentProgress = missionProgressRef.current;
        if (currentProgress !== undefined) {
          const paused = {
            ...currentProgress,
            activeObjectiveId: null,
            objectives: currentProgress.objectives.map((objective) =>
              objective.status === "running"
                ? { ...objective, status: "pending" as const }
                : objective,
            ),
          };
          missionProgressRef.current = paused;
          setMissionProgressView(paused);
        }
        missionStatusRef.current = "paused";
        updateMessage(assistant.id, {
          content: "Mission interrompue. Les objectifs non validés restent en attente.",
          status: "cancelled",
        });
      } else {
        if (error instanceof Error && error.message.includes("Lease de mission perdu")) {
          setLeaseView({ status: "lost" });
        }
        updateMessage(assistant.id, {
          content: `Je n’ai pas pu exécuter la mission : ${error instanceof Error ? error.message : "erreur inconnue"}`,
          status: "error",
        });
      }
    } finally {
      window.clearInterval(renewTimer);
      await leaseRequest("release", runLeaseId);
      activeAssistantRef.current = null;
      runAbortRef.current = null;
      executingRef.current = false;
      setRunning(false);
    }
  };

  const keepMissionResult = async (): Promise<void> => {
    if (
      missionPending === null ||
      (missionPending.interaction.kind !== "validation" &&
        missionPending.interaction.kind !== "confirmation")
    ) {
      return;
    }
    const progress = missionProgressRef.current;
    const objective = missionObjectivesRef.current.find(
      (entry) => entry.key === missionPending.objectiveKey,
    );
    if (progress === undefined || objective === undefined) return;
    currentParamsRef.current = missionPending.values;
    addRevision(objective.title, missionPending.values, missionPending.observation.stateHash ?? "");
    const nextProgress = acceptMissionObjectiveWithGaps(
      progress,
      missionPending.objectiveKey,
      "user",
      "Validation utilisateur du résultat candidat.",
    );
    missionProgressRef.current = nextProgress;
    setMissionProgressView(nextProgress);
    updateMessage(missionPending.assistantId, {
      content:
        "J’ai conservé ce résultat. Les objectifs dépendants peuvent rester bloqués tant que celui-ci n’est pas techniquement satisfait ; utilise Réessayer si le rendu ne te convient pas.",
      status: "success",
    });
    setMissionPending(null);
    await executeMission();
  };

  const correctMissionResult = async (): Promise<void> => {
    if (missionPending === null) return;
    const text = interactionText.trim();
    if (text === "") {
      updateMessage(missionPending.assistantId, {
        content: "Précise ce qu’il faut corriger pour continuer la mission.",
        status: "warning",
      });
      return;
    }
    const progress = missionProgressRef.current;
    if (progress === undefined) return;
    const objective = missionObjectivesRef.current.find(
      (entry) => entry.key === missionPending.objectiveKey,
    );
    if (objective === undefined) return;
    missionObjectivesRef.current = missionObjectivesRef.current.map((entry) =>
      entry.key === objective.key
        ? {
            ...entry,
            goal: appendUserClarification(
              entry.goal,
              missionPending.interaction.question,
              missionPending.interaction.options,
              text,
            ),
          }
        : entry,
    );
    setMissionObjectivesView(missionObjectivesRef.current);
    currentParamsRef.current = missionPending.baseValues;
    await applyPreview(missionPending.baseValues);
    missionProgressRef.current = {
      ...progress,
      activeObjectiveId: null,
      objectives: progress.objectives.map((entry) =>
        entry.key === objective.key ? { ...entry, status: "pending" as const } : entry,
      ),
    };
    setMissionProgressView(missionProgressRef.current);
    setInteractionText("");
    setMissionPending(null);
    await executeMission();
  };

  const cancelMissionResult = async (): Promise<void> => {
    if (missionPending === null) return;
    const progress = missionProgressRef.current;
    if (progress !== undefined) {
      missionProgressRef.current = {
        ...progress,
        activeObjectiveId: null,
        objectives: progress.objectives.map((entry) =>
          entry.key === missionPending.objectiveKey
            ? { ...entry, status: "pending" as const }
            : entry,
        ),
      };
      setMissionProgressView(missionProgressRef.current);
    }
    currentParamsRef.current = missionPending.baseValues;
    await applyPreview(missionPending.baseValues);
    updateMessage(missionPending.assistantId, {
      content: "J’ai annulé le candidat. L’objectif reste en attente.",
      status: "cancelled",
    });
    setMissionPending(null);
  };

  const retryObjective = async (key: string): Promise<void> => {
    if (running || decomposing || coherenceLost) return;
    const progress = missionProgressRef.current;
    if (progress === undefined) return;
    const objective = missionObjectivesRef.current.find((entry) => entry.key === key);
    if (objective === undefined) return;
    const reopened = reopenMissionObjective(progress, key, "Réessai demandé par l’utilisateur.");
    missionProgressRef.current = reopened;
    setMissionProgressView(reopened);
    setValidationReport(null);
    setMissionPending(null);
    addMessage(
      "assistant",
      `Je remets l’objectif « ${objective.title} » en attente et je relance l’exécution.`,
    );
    await executeMission();
  };

  const startNewConversation = async (): Promise<void> => {
    if (running) return;
    const baseline = currentParamsRef.current;
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new: true, surface, params: baseline }),
      });
      if (!response.ok) throw new Error("Impossible de créer la conversation");
      const data = (await response.json()) as { session: { id: string } };
      sessionIdRef.current = data.session.id;
      setSessionId(data.session.id);
      requestIdRef.current = null;
      const url = new URL(window.location.href);
      url.searchParams.set("surface", surface);
      url.searchParams.set("session", data.session.id);
      window.history.replaceState(null, "", url);
      missionIdRef.current = "legacy-mission";
      setMessages([]);
      setRevisions([
        {
          id: "initial",
          label: "État initial",
          createdAt: new Date().toISOString(),
          values: cloneValues(baseline),
          stateHash: "initial",
        },
      ]);
      setCurrentRevisionId("initial");
      setGoal("");
      setPendingInteraction(null);
      setInteractionText("");
      setHistoryOpen(false);
      currentParamsRef.current = baseline;
      candidateAppliedRef.current = false;
      missionAttemptsRef.current = 0;
      missionElapsedMsRef.current = 0;
      missionStartedAtRef.current = new Date().toISOString();
      missionStatusRef.current = "active";
      lastAttemptRef.current = null;
      knowledgeRef.current = [];
      analysisContextRef.current = null;
      memoryRef.current = emptyAgentMemory();
      leaseRawRef.current = null;
      missionsRef.current = [];
      stateVersionRef.current = 0;
      missionProgressRef.current = undefined;
      missionObjectivesRef.current = [];
      missionGoalRef.current = "";
      setMissionProgressView(undefined);
      setMissionObjectivesView([]);
      setValidationReport(null);
      await applyPreview(baseline);
      hydratedRef.current = true;
    } catch (error) {
      console.error("Nouvelle conversation impossible", error);
    }
  };

  const startNewMission = async (): Promise<void> => {
    if (running || sessionIdRef.current === null) return;
    try {
      const baseline = currentParamsRef.current;
      missionIdRef.current = crypto.randomUUID();
      analysisContextRef.current = null;
      leaseRawRef.current = null;
      setGoal("");
      setPendingInteraction(null);
      setInteractionText("");
      setHistoryOpen(false);
      currentParamsRef.current = baseline;
      candidateAppliedRef.current = false;
      missionAttemptsRef.current = 0;
      missionElapsedMsRef.current = 0;
      missionStartedAtRef.current = new Date().toISOString();
      missionStatusRef.current = "active";
      lastAttemptRef.current = null;
      memoryRef.current = applyKnowledgeToMemory(emptyAgentMemory(), knowledgeRef.current);
      missionProgressRef.current = undefined;
      missionObjectivesRef.current = [];
      missionGoalRef.current = "";
      setMissionProgressView(undefined);
      setMissionObjectivesView([]);
      setValidationReport(null);
      await applyPreview(baseline);
    } catch (error) {
      console.error("Nouvelle mission impossible", error);
    }
  };

  const restoreIfCandidateApplied = async (): Promise<boolean> => {
    if (!candidateAppliedRef.current) return true;
    return restoreAccepted();
  };

  const reconcileTerminalFailure = (reason: string): void => {
    emit({
      phase: "decision",
      title: "Mission interrompue",
      detail: reason,
      status: "error",
    });
    const progress = missionProgressRef.current;
    missionStatusRef.current = "paused";
    setPendingInteraction(null);
    setMissionPending(null);
    if (progress === undefined) return;
    const activeId = progress.activeObjectiveId;
    if (activeId === null) return;
    const nextProgress: MissionProgress = {
      ...progress,
      activeObjectiveId: null,
      objectives: progress.objectives.map((objective) =>
        objective.id === activeId && objective.status === "running"
          ? {
              ...objective,
              status: "failed",
              lastError: reason,
            }
          : objective,
      ),
    };
    missionProgressRef.current = nextProgress;
    setMissionProgressView(nextProgress);
  };

  const runAgent = async (userInstruction = ""): Promise<void> => {
    const request = userInstruction.trim() === "" ? goal.trim() : userInstruction.trim();
    if (running || coherenceLost || request === "") return;
    const effectiveGoal =
      userInstruction.trim() === ""
        ? request
        : `${goal.trim()}\n\nPrécision utilisateur : ${request}`;
    const values = currentParamsRef.current;
    if (missionGoalRef.current.trim() === "") missionGoalRef.current = request;
    setGoal("");
    const runStartedAt = Date.now();
    missionRunStartedAtRef.current = runStartedAt;
    const budgetStartedAt = new Date(runStartedAt - missionElapsedMsRef.current).toISOString();
    const controller = new AbortController();
    runAbortRef.current = controller;
    cancelRequestedRef.current = false;
    activeRequestRef.current = effectiveGoal;
    historyRef.current = conversationHistory(messages, summaryRef.current);
    traceRef.current = [];
    const requestId = requestIdRef.current ?? undefined;
    const assistant = createMessage("assistant", "", {
      status: "running",
      trace: [],
      ...(requestId === undefined ? {} : { requestId }),
    });
    activeAssistantRef.current = assistant.id;
    setRunning(true);
    setPendingInteraction(null);
    setInteractionText("");
    setMessages((current) => [
      ...current,
      createMessage("user", request, requestId === undefined ? {} : { requestId }),
      assistant,
    ]);

    try {
      const result = await runAgentLoop({
        goal: effectiveGoal,
        values,
        initialAttempts: missionAttemptsRef.current,
        startedAt: budgetStartedAt,
        maxDurationMs: timeouts.missionMs,
        memory: memoryRef.current,
        ports: {
          initialObservation: async () => observeValues(values),
          plan,
          execute,
          observeCandidate: async (candidateValues) => {
            candidateAppliedRef.current = true;
            const applied = await applyPreview(candidateValues, controller.signal);
            return buildAgentObservation({ values: candidateValues, render: applied.render });
          },
          restore: async (restoredValues) => {
            const restored = await applyPreview(restoredValues);
            return buildAgentObservation({ values: restoredValues, render: restored.render });
          },
          verify,
          emit,
        },
      });

      if (cancelRequestedRef.current) {
        const restored = await restoreAccepted();
        missionStatusRef.current = "paused";
        reconcileTerminalFailure("Traitement annulé.");
        updateMessage(assistant.id, {
          content: cancelledMessage(),
          status: "cancelled",
        });
        if (!restored) setCoherenceLost(true);
        return;
      }
      missionAttemptsRef.current = result.attempts;
      lastAttemptRef.current = result.lastAttempt;

      if (result.status === "success") {
        missionStatusRef.current = "active";
        candidateAppliedRef.current = false;
        currentParamsRef.current = result.values;
        setCoherenceLost(false);
        const revisionId = addRevision(request, result.values, result.observation.stateHash);
        updateMessage(assistant.id, {
          content: assistantResultMessage(result, request),
          status: "success",
          revisionId,
        });
      } else if (result.status === "inconsistent") {
        missionStatusRef.current = "paused";
        setCoherenceLost(true);
        updateMessage(assistant.id, {
          content: inconsistentMessage(result.reason),
          status: "error",
        });
      } else if (result.status === "awaiting_user_input") {
        missionStatusRef.current = "waiting_user";
        setPendingInteraction({
          assistantId: assistant.id,
          request: result.interaction,
          values: result.values,
          observation: result.observation,
          baseValues: result.baseValues,
          baseObservation: result.baseObservation,
          lastAttempt: result.lastAttempt,
        });
        updateMessage(assistant.id, {
          content: assistantResultMessage(result, request),
          status: "warning",
        });
      } else if (result.status === "clarification") {
        missionStatusRef.current = "waiting_user";
        setPendingInteraction({
          assistantId: assistant.id,
          request: result.interaction,
          values: null,
          observation: null,
          baseValues: currentParamsRef.current,
          baseObservation: result.observation,
          lastAttempt: result.lastAttempt,
        });
        updateMessage(assistant.id, {
          content: assistantResultMessage(result, request),
          status: "warning",
        });
      } else if (result.status === "blocked" || result.status === "failed") {
        reconcileTerminalFailure(result.reason);
        updateMessage(assistant.id, {
          content: "Je vérifie ce qui a bloqué et je prépare une piste de correction…",
          status: "error",
        });
        const progress = missionProgressRef.current;
        const failureReport =
          /budget/i.test(result.reason) || progress === undefined
            ? null
            : buildMissionFailureReport({
                missionId: missionIdRef.current ?? "legacy-mission",
                progress,
                objectives: missionObjectivesRef.current,
                reason: result.reason,
                status: result.status,
                trace: traceRef.current,
              });
        const explanation = await explainFailure(
          request,
          result,
          traceRef.current,
          controller.signal,
          failureReport,
        );
        if (cancelRequestedRef.current) {
          const restored = await restoreIfCandidateApplied();
          updateMessage(assistant.id, { content: cancelledMessage(), status: "cancelled" });
          if (!restored) setCoherenceLost(true);
          return;
        }
        if (explanation?.usage !== undefined) {
          emit({
            phase: "decision",
            title: "Consommation IA · explication",
            status: "success",
            tokensIn: explanation.usage.promptTokens,
            tokensOut: explanation.usage.completionTokens,
          });
        }
        updateMessage(assistant.id, {
          content:
            explanation?.message ??
            (failureReport === null
              ? assistantResultMessage(result, request)
              : formatMissionFailureReport(failureReport)),
          status: result.status === "blocked" ? "warning" : "error",
        });
      } else {
        updateMessage(assistant.id, {
          content: assistantResultMessage(result, request),
          status: "warning",
        });
      }
    } catch (error) {
      missionStatusRef.current = "paused";
      const timeout = error instanceof AgentTimeoutError;
      const aborted =
        cancelRequestedRef.current ||
        error instanceof AgentCancelledError ||
        controller.signal.aborted;
      const candidateWasApplied = candidateAppliedRef.current;
      const progress = missionProgressRef.current;
      const failureReport =
        progress === undefined
          ? null
          : buildMissionFailureReport({
              missionId: missionIdRef.current ?? "legacy-mission",
              progress,
              objectives: missionObjectivesRef.current,
              reason: error instanceof Error ? error.message : "Erreur terminale.",
              status: "failed",
              trace: traceRef.current,
            });
      const failureSuffix =
        failureReport === null ? "" : `\n\n${formatMissionFailureReport(failureReport)}`;

      if (timeout) {
        const phase =
          error.phase === "initial-observation" ||
          error.phase === "thought" ||
          error.phase === "action" ||
          error.phase === "observation" ||
          error.phase === "decision"
            ? error.phase
            : "decision";
        emit({
          phase,
          title: "Délai dépassé",
          detail: `${error.message} · cause=timeout · phase=${error.phase}`,
          status: "error",
          durationMs: error.elapsedMs,
          timeoutMs: error.timeoutMs,
          cause: "timeout",
        });
        reconcileTerminalFailure(error.message);
        const restored = await restoreIfCandidateApplied();
        updateMessage(assistant.id, {
          content: restored
            ? `La phase « ${error.phase} » a dépassé le délai autorisé. ${candidateWasApplied ? "Le candidat a été annulé." : "Aucune modification n’a été appliquée."}`
            : "La phase a dépassé le délai autorisé et je ne peux pas garantir la cohérence de l’aperçu. Recharge la page.",
          status: restored ? "warning" : "error",
        });
        if (!restored) setCoherenceLost(true);
        return;
      }

      if (error instanceof AgentHttpError) {
        emit({
          phase:
            error.phase === "thought" || error.phase === "action" || error.phase === "observation"
              ? error.phase
              : "decision",
          title: "Erreur technique",
          detail: `HTTP ${error.status} · phase=${error.phase} · ${error.body}`,
          status: "error",
          cause: "http_error",
        });
        reconcileTerminalFailure(`HTTP ${error.status} · phase=${error.phase} · ${error.body}`);
        const restored = await restoreIfCandidateApplied();
        updateMessage(assistant.id, {
          content: restored
            ? candidateWasApplied
              ? "Le service a renvoyé une erreur technique. L’état précédent de l’aperçu a été restauré."
              : "Le service a renvoyé une erreur technique. Aucune modification n’a été appliquée."
            : "Erreur technique et restauration incertaine. Recharge la page.",
          status: "error",
        });
        if (!restored) setCoherenceLost(true);
        return;
      }

      if (aborted) {
        reconcileTerminalFailure("Traitement annulé.");
        const restored = await restoreIfCandidateApplied();
        updateMessage(assistant.id, { content: cancelledMessage(), status: "cancelled" });
        if (!restored) setCoherenceLost(true);
        return;
      }

      reconcileTerminalFailure(error instanceof Error ? error.message : "Erreur terminale.");
      const restored = await restoreIfCandidateApplied();
      updateMessage(assistant.id, {
        content: `${
          restored
            ? candidateWasApplied
              ? "Je n’ai pas pu terminer cette demande. L’état précédent de l’aperçu a été restauré."
              : "Je n’ai pas pu terminer cette demande. Aucune modification n’a été appliquée."
            : "Je n’ai pas pu terminer cette demande et je ne peux pas garantir la cohérence de l’aperçu. Recharge la page."
        }${failureSuffix}`,
        status: "error",
      });
      if (!restored) setCoherenceLost(true);
    } finally {
      if (missionRunStartedAtRef.current !== null) {
        missionElapsedMsRef.current += Date.now() - missionRunStartedAtRef.current;
        missionRunStartedAtRef.current = null;
      }
      activeAssistantRef.current = null;
      runAbortRef.current = null;
      setRunning(false);
    }
  };

  const cancelRun = (): void => {
    if (!running) return;
    cancelRequestedRef.current = true;
    emit({ phase: "decision", title: "Annulation demandée", status: "warning" });
    if (activeAssistantRef.current !== null) {
      updateMessage(activeAssistantRef.current, {
        content: "Annulation en cours…",
        status: "warning",
      });
    }
    runAbortRef.current?.abort();
  };

  const keepInteraction = (): void => {
    if (
      pendingInteraction === null ||
      pendingInteraction.values === null ||
      pendingInteraction.observation === null
    ) {
      return;
    }
    currentParamsRef.current = pendingInteraction.values;
    candidateAppliedRef.current = false;
    missionStatusRef.current = "active";
    lastAttemptRef.current = pendingInteraction.lastAttempt;
    addRevision(
      goal.trim() || "Résultat accepté",
      pendingInteraction.values,
      pendingInteraction.observation.stateHash,
    );
    updateMessage(pendingInteraction.assistantId, {
      content:
        "J’ai conservé ce résultat dans l’aperçu. Tu peux continuer à partir de cet état ou demander une nouvelle modification.",
      status: "success",
    });
    setPendingInteraction(null);
  };

  const restoreInteraction = async (
    label: string,
    status: NonNullable<ChatMessage["status"]>,
  ): Promise<boolean> => {
    if (pendingInteraction === null) return false;
    try {
      const restored = await applyPreview(pendingInteraction.baseValues);
      buildAgentObservation({ values: pendingInteraction.baseValues, render: restored.render });
      currentParamsRef.current = pendingInteraction.baseValues;
      candidateAppliedRef.current = false;
      missionStatusRef.current = "active";
      updateMessage(pendingInteraction.assistantId, { content: label, status });
      setPendingInteraction(null);
      setInteractionText("");
      return true;
    } catch (error) {
      setCoherenceLost(true);
      console.error("Restauration de l’interaction impossible", error);
      updateMessage(pendingInteraction.assistantId, {
        content: "Je n’ai pas pu restaurer l’aperçu. Recharge la page avant de continuer.",
        status: "error",
      });
      return false;
    }
  };

  const defaultInteractionOption = (): string => {
    if (pendingInteraction === null) return "";
    return (
      pendingInteraction.request.options.find(
        (option) => option.id !== "keep" && option.id !== "cancel",
      )?.id ?? "clarify"
    );
  };

  const submitInteraction = async (optionId?: string): Promise<void> => {
    if (pendingInteraction === null) return;
    const selectedId =
      optionId ??
      pendingInteraction.request.options.find(
        (option) => option.id !== "keep" && option.id !== "cancel",
      )?.id;
    if (selectedId === undefined) return;
    if (selectedId === "keep") {
      keepInteraction();
      return;
    }
    if (selectedId === "cancel") {
      await restoreInteraction("J’ai annulé la modification.", "cancelled");
      return;
    }
    const selected = pendingInteraction.request.options.find((option) => option.id === selectedId);
    const text = interactionText.trim();
    if (text === "") {
      updateMessage(pendingInteraction.assistantId, {
        content: "Précise ce que tu souhaites corriger pour que je puisse continuer.",
        status: "warning",
      });
      return;
    }
    const instruction = selected === undefined ? text : `${selected.label} : ${text}`;
    const restored = await restoreInteraction("Je prépare une nouvelle tentative.", "warning");
    if (restored) await runAgent(instruction);
  };

  const restoreRevision = async (revisionSnapshot: RevisionSnapshot): Promise<void> => {
    if (running || coherenceLost || pendingInteraction !== null) return;
    const confirmed = window.confirm(
      `Revenir à « ${revisionSnapshot.label} » ? Les modifications non conservées de l’aperçu seront remplacées.`,
    );
    if (!confirmed) return;
    try {
      const restored = await applyPreview(revisionSnapshot.values);
      buildAgentObservation({ values: revisionSnapshot.values, render: restored.render });
      currentParamsRef.current = revisionSnapshot.values;
      candidateAppliedRef.current = false;
      missionStatusRef.current = "active";
      if (missionProgressRef.current !== undefined) {
        const reopened = reopenAllMissionObjectives(
          missionProgressRef.current,
          `Révision ${revisionSnapshot.label} restaurée : objectifs à réévaluer.`,
        );
        missionProgressRef.current = reopened;
        setMissionProgressView(reopened);
      }
      setCurrentRevisionId(revisionSnapshot.id);
      setHistoryOpen(false);
      setMessages((current) => [
        ...current,
        createMessage(
          "assistant",
          `J’ai restauré l’état « ${revisionSnapshot.label} ». Les modifications suivantes ont été annulées.`,
          { status: "success" },
        ),
      ]);
    } catch (error) {
      setCoherenceLost(true);
      console.error("Restauration de la révision impossible", error);
      setMessages((current) => [
        ...current,
        createMessage(
          "assistant",
          "Je n’ai pas pu restaurer cet état. Recharge la page avant de continuer.",
          { status: "error" },
        ),
      ]);
    }
  };

  const previewSrc =
    previewToken === null
      ? ""
      : `/liens/${linkId}/apercu?embed=1&surface=${surface}&preview=${encodeURIComponent(previewToken)}&v=${revision}`;

  const thresholdTokens = summaryView?.thresholdTokens ?? 200000;
  const contextTokens = estimateConversationContextTokens(messages, summaryView);
  const contextPercent = Math.min(
    100,
    Math.round((contextTokens / Math.max(thresholdTokens, 1)) * 100),
  );

  const lastAssistantByRequest = new Map<string, string>();
  for (const message of messages) {
    if (message.role === "assistant" && message.requestId !== undefined) {
      lastAssistantByRequest.set(message.requestId, message.id);
    }
  }

  return (
    <div className={styles.pageFrame}>
      <header className={styles.pageBanner}>
        <strong>
          Agent Beta — Je peux uniquement modifier ce que le Template autorise. Décrivez la
          modification souhaitée.
        </strong>
        <span>
          Testé principalement avec Puzzle et des demandes simples : changement de couleur, ajout de
          section, ajout d’article, etc.
        </span>
      </header>
      <main className={styles.shell} data-mobile-tab={mobileTab}>
        <nav className={styles.mobileTabs} aria-label="Vue de l’assistant">
          <button
            type="button"
            data-active={mobileTab === "chat"}
            aria-label="Conversation"
            title="Conversation"
            onClick={() => setMobileTab("chat")}
          >
            <IconChat />
          </button>
          <button
            type="button"
            data-active={mobileTab === "preview"}
            aria-label="Aperçu"
            title="Aperçu"
            onClick={() => setMobileTab("preview")}
          >
            <IconPreview />
          </button>
        </nav>
        <aside className={styles.panel}>
          <header className={styles.header}>
            <div>
              <span className={styles.eyebrow}>AGENT BETA · ÉDITION ASSISTÉE</span>
              <strong>{label}</strong>
            </div>
            <div className={styles.contextMeter}>
              <button
                type="button"
                className={`${styles.historyButton} ${styles.headerIconButton}`}
                aria-label="Compresser le contexte conversationnel"
                title={
                  messages.length <= 20
                    ? "Pas assez de messages anciens à compresser"
                    : `Compresser le contexte · seuil ${summaryView?.thresholdTokens ?? 200000} tokens`
                }
                disabled={summarizing || messages.length <= 20}
                onClick={() => void compressConversationContext()}
              >
                <IconCompress />
              </button>
              <span
                title={`${contextTokens} tokens estimés / ${thresholdTokens} · ${Math.max(
                  0,
                  thresholdTokens - contextTokens,
                )} restants`}
              >
                {contextPercent}%
              </span>
            </div>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={`${styles.historyButton} ${styles.headerIconButton}`}
                aria-label="Nouvelle conversation"
                title="Nouvelle conversation"
                onClick={() => void startNewConversation()}
                disabled={running}
              >
                <IconChatPlus />
              </button>
              <button
                type="button"
                className={`${styles.historyButton} ${styles.headerIconButton}`}
                aria-label="Conversations"
                title="Conversations"
                onClick={() => void loadConversations()}
              >
                <IconConversations />
              </button>
              <button
                type="button"
                className={`${styles.historyButton} ${styles.headerIconButton}`}
                aria-label="Historique des traitements"
                title="Historique des traitements"
                onClick={() => setHistoryOpen(true)}
              >
                <IconHistory />
              </button>
            </div>
          </header>

          {notice === null ? null : (
            <p className={styles.notice} data-tone={notice.tone} role="status">
              {notice.text}
            </p>
          )}

          {coherenceLost ? (
            <p className={styles.warning}>
              La cohérence de l’aperçu n’est plus garantie. Recharge la page.
            </p>
          ) : null}

          <div className={styles.chat} aria-live="polite">
            {messages.map((message) => (
              <article key={message.id} className={styles.message} data-role={message.role}>
                <div className={styles.messageTopline}>
                  <span className={styles.messageRole}>
                    {message.role === "user" ? "Vous" : "Assistant"}
                  </span>
                  <div className={styles.messageActions}>
                    <button
                      type="button"
                      className={styles.messageAction}
                      aria-label="Copier le message"
                      title="Copier le message"
                      onClick={() => void copyMessage(message)}
                    >
                      <IconCopy />
                    </button>
                    {message.role === "assistant" &&
                    message.revisionId !== undefined &&
                    revisions.some((entry) => entry.id === message.revisionId) ? (
                      <button
                        type="button"
                        className={styles.messageAction}
                        aria-label="Restaurer l’état de ce message"
                        title="Restaurer l’état de ce message"
                        disabled={running || coherenceLost || pendingInteraction !== null}
                        onClick={() => {
                          const snapshot = revisions.find(
                            (entry) => entry.id === message.revisionId,
                          );
                          if (snapshot !== undefined) void restoreRevision(snapshot);
                        }}
                      >
                        <IconRestore />
                      </button>
                    ) : null}
                  </div>
                </div>
                {message.content === "" ? (
                  <p className={styles.thinking}>
                    {message.status === "running" ? "Je travaille sur votre demande…" : "…"}
                  </p>
                ) : (
                  <p>{message.content}</p>
                )}
                {message.role === "assistant" &&
                message.requestId !== undefined &&
                lastAssistantByRequest.get(message.requestId) === message.id ? (
                  <div className={styles.messageTree}>
                    <TreatmentTree
                      messages={messages.filter((entry) => entry.requestId === message.requestId)}
                      objectives={
                        message.requestId === requestIdRef.current &&
                        messages.some(
                          (entry) =>
                            entry.requestId === message.requestId &&
                            (entry.trace ?? []).some((event) => event.objectiveKey !== undefined),
                        )
                          ? missionObjectivesView
                          : []
                      }
                      progress={
                        message.requestId === requestIdRef.current ? missionProgressView : undefined
                      }
                      validationReport={
                        message.requestId === requestIdRef.current ? validationReport : null
                      }
                      missionStatus={
                        message.requestId === requestIdRef.current
                          ? missionStatusRef.current
                          : "completed"
                      }
                      analysisContext={
                        messages.find(
                          (entry) =>
                            entry.requestId === message.requestId &&
                            entry.analysisContext !== undefined,
                        )?.analysisContext
                      }
                      leaseActive={leaseView.status === "mine" || leaseView.status === "busy"}
                      retryDisabled={
                        message.requestId !== requestIdRef.current ||
                        running ||
                        decomposing ||
                        coherenceLost
                      }
                      onRetry={(key) => {
                        if (message.requestId === requestIdRef.current) void retryObjective(key);
                      }}
                    />
                  </div>
                ) : null}
                {message.role === "assistant" &&
                message.requestId === requestIdRef.current &&
                missionObjectivesView.length > 0 &&
                missionStatusRef.current !== "active" &&
                !running ? (
                  <button
                    type="button"
                    className={styles.inlineValidate}
                    disabled={decomposing || coherenceLost}
                    onClick={() => void validateCurrentMission()}
                  >
                    Valider
                  </button>
                ) : null}
              </article>
            ))}
            <div ref={chatEndRef} />
          </div>

          {pendingInteraction === null ? null : (
            <section className={styles.interaction}>
              <p className={styles.interactionQuestion}>{pendingInteraction.request.question}</p>
              <div className={styles.interactionOptions}>
                {pendingInteraction.request.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={option.id === "keep" ? styles.keep : styles.cancel}
                    onClick={() => void submitInteraction(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <textarea
                className={styles.input}
                rows={2}
                value={interactionText}
                onChange={(event) => setInteractionText(event.target.value)}
                placeholder="Précisez votre réponse ou la correction à appliquer…"
              />
              <button
                type="button"
                className={styles.secondary}
                onClick={() => void submitInteraction(defaultInteractionOption())}
              >
                Envoyer la précision
              </button>
            </section>
          )}

          {missionPending === null ? null : (
            <section className={styles.interaction}>
              <p className={styles.interactionQuestion}>{missionPending.interaction.question}</p>
              <div className={styles.interactionOptions}>
                <button
                  type="button"
                  className={styles.keep}
                  onClick={() => void keepMissionResult()}
                >
                  Garder
                </button>
                <button
                  type="button"
                  className={styles.cancel}
                  onClick={() => void cancelMissionResult()}
                >
                  Annuler
                </button>
              </div>
              <textarea
                className={styles.input}
                rows={2}
                value={interactionText}
                onChange={(event) => setInteractionText(event.target.value)}
                placeholder="Corriger : précisez ce qu’il faut modifier…"
              />
              <button
                type="button"
                className={styles.secondary}
                onClick={() => void correctMissionResult()}
              >
                Envoyer la correction
              </button>
            </section>
          )}

          {leaseView.status === "free" ? null : (
            <section className={styles.leaseInfo} data-status={leaseView.status}>
              <strong>
                {leaseView.status === "mine"
                  ? "Exécution en cours dans cette session"
                  : leaseView.status === "busy"
                    ? "Exécution en cours dans une autre session"
                    : leaseView.status === "expired"
                      ? "Exécution interrompue : lease expiré"
                      : "Lease d’exécution perdu"}
              </strong>
              {leaseView.expiresAt === undefined ? null : (
                <span>Expire à {new Date(leaseView.expiresAt).toLocaleTimeString()}</span>
              )}
              {leaseView.status === "busy" ? (
                <span>Attends l’expiration ou récupère la mission après ce délai.</span>
              ) : leaseView.status === "expired" || leaseView.status === "lost" ? (
                <button
                  type="button"
                  className={styles.historyButton}
                  onClick={() => void executeMission()}
                >
                  Reprendre l’exécution
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.historyButton}
                  onClick={() => void releaseLease()}
                >
                  Libérer le lease
                </button>
              )}
            </section>
          )}

          <form
            className={styles.composer}
            onSubmit={(event) => {
              event.preventDefault();
              void handleUserTurn();
            }}
          >
            <textarea
              className={styles.input}
              rows={2}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Décrivez la modification souhaitée…"
              disabled={running || routing || coherenceLost || missionPending !== null}
            />
            <div className={styles.composerActions}>
              {running ? (
                <button type="button" className={styles.cancelAction} onClick={cancelRun}>
                  Annuler
                </button>
              ) : null}
              <button
                type="submit"
                className={`${styles.primary} ${styles.iconButton}`}
                aria-label="Envoyer le message"
                title="Envoyer"
                disabled={
                  running || routing || coherenceLost || goal.trim() === "" || previewToken === null
                }
              >
                <IconSend />
              </button>
            </div>
          </form>
        </aside>

        {conversationsOpen ? (
          <div className={styles.drawerBackdrop}>
            <aside className={styles.drawer}>
              <div className={styles.drawerHeader}>
                <strong>Conversations</strong>
                <div className={styles.headerActions}>
                  <button
                    type="button"
                    className={styles.close}
                    onClick={() => void copyConversationLink()}
                  >
                    Copier le lien
                  </button>
                  <button
                    type="button"
                    className={styles.close}
                    onClick={() => setConversationsOpen(false)}
                  >
                    Fermer
                  </button>
                </div>
              </div>
              {conversationsLoading ? (
                <p className={styles.hint}>Chargement des conversations…</p>
              ) : conversations.length === 0 ? (
                <p className={styles.hint}>Aucune conversation pour cette surface.</p>
              ) : (
                <div className={styles.revisionList}>
                  {conversations.map((conversation) => (
                    <div key={conversation.id} className={styles.conversationRow}>
                      <button
                        type="button"
                        className={styles.revision}
                        disabled={running}
                        onClick={() => void openConversation(conversation)}
                      >
                        <strong>{conversation.title}</strong>
                        <span>
                          {new Date(conversation.updatedAt).toLocaleString()} ·{" "}
                          {conversation.messageCount} message(s)
                        </span>
                        <em>
                          {conversation.status === "active" ? "Ouvrir" : "Reprendre"}
                          {conversation.missionStatus === null
                            ? ""
                            : ` · mission ${conversation.missionStatus}`}
                        </em>
                      </button>
                      <button
                        type="button"
                        className={styles.conversationDelete}
                        aria-label={`Supprimer la conversation « ${conversation.title} »`}
                        title="Supprimer la conversation"
                        disabled={running}
                        onClick={() => void deleteConversation(conversation)}
                      >
                        <IconTrash />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </aside>
          </div>
        ) : null}

        {historyOpen ? (
          <div className={styles.drawerBackdrop}>
            <aside className={styles.drawer}>
              <div className={styles.drawerHeader}>
                <strong>Historique de l’aperçu</strong>
                <button
                  type="button"
                  className={styles.close}
                  onClick={() => setHistoryOpen(false)}
                >
                  Fermer
                </button>
              </div>
              <div className={styles.revisionList}>
                {[...revisions].reverse().map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={styles.revision}
                    data-current={entry.id === currentRevisionId}
                    disabled={running || coherenceLost || pendingInteraction !== null}
                    onClick={() => void restoreRevision(entry)}
                  >
                    <strong>{entry.label}</strong>
                    <span>{new Date(entry.createdAt).toLocaleString()}</span>
                    {entry.id === currentRevisionId ? (
                      <em>État courant</em>
                    ) : (
                      <em>Revenir à cet état</em>
                    )}
                  </button>
                ))}
              </div>
            </aside>
          </div>
        ) : null}

        <section className={styles.preview}>
          <header className={styles.previewHeader}>
            <div>
              <strong>Aperçu</strong>
              <span className={styles.hint}>Surface {surface}</span>
            </div>
            <div className={styles.previewHeaderActions}>
              <button
                type="button"
                className={styles.previewResetButton}
                aria-label="Réinitialiser le template aux valeurs par défaut"
                title="Réinitialiser le template aux valeurs par défaut"
                disabled={running || coherenceLost}
                onClick={() => void resetTemplate()}
              >
                <IconResetTemplate />
              </button>
              <button
                type="button"
                className={styles.applyButton}
                disabled={applying || running || sessionId === null || coherenceLost}
                onClick={() => void applyConversationGlobally()}
              >
                {applying ? "Application…" : "Appliquer"}
              </button>
            </div>
          </header>
          <div className={styles.previewBody}>
            {previewSrc === "" ? (
              <p>Préparation de l’aperçu…</p>
            ) : (
              <iframe
                key={previewSrc}
                ref={iframeRef}
                src={previewSrc}
                title="Aperçu agent"
                onLoad={() => {
                  iframeLoadRef.current += 1;
                }}
              />
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
