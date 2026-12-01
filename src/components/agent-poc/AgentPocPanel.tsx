"use client";

import { useEffect, useRef, useState } from "react";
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
  acceptMissionObjectiveWithGaps,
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
import type { MissionValidationReport } from "@/application/use-cases/visual-templates/agent-poc/validate-mission";
import type { TemplateEditPlan } from "@/domain/template-edit-plan";
import type { TemplateParamValues } from "@/domain/template-params";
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
  options: { status?: NonNullable<ChatMessage["status"]>; trace?: AgentLoopEvent[] } = {},
): ChatMessage {
  return {
    id: messageId(role, Number(`${Date.now()}${Math.floor(Math.random() * 1000)}`)),
    role,
    content,
    at: new Date().toISOString(),
    ...(options.status === undefined ? {} : { status: options.status }),
    ...(options.trace === undefined ? {} : { trace: options.trace }),
  };
}

function assistantTraceSummary(message: ChatMessage): string {
  const trace = message.trace ?? [];
  if (trace.length === 0) return "Aucune opération";
  const errors = trace.filter((entry) => entry.status === "error").length;
  const status =
    errors > 0
      ? "erreur"
      : message.status === "running"
        ? "en cours"
        : message.status === "cancelled"
          ? "annulé"
          : message.status === "warning"
            ? "à valider"
            : "succès";
  return `${trace.length} opération${trace.length > 1 ? "s" : ""} · ${status}`;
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
  const [messages, setMessages] = useState<ChatMessage[]>([
    createMessage(
      "assistant",
      "Bonjour. Décrivez la modification que vous souhaitez apporter à votre interface. Je prépare le changement, je le vérifie, puis vous validez le résultat.",
    ),
  ]);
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
    patch: Partial<Pick<ChatMessage, "content" | "status" | "trace">>,
  ): void => {
    setMessages((current) =>
      current.map((message) => (message.id === id ? { ...message, ...patch } : message)),
    );
  };

  const addMessage = (role: ChatMessage["role"], content: string): void => {
    setMessages((current) => [...current, createMessage(role, content)]);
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
            setMessages(normalizePersistedMessages(conversation.messages as ChatMessage[]));
            setRevisions(conversation.revisions as RevisionSnapshot[]);
            setCurrentRevisionId(conversation.currentRevisionId);
            currentParamsRef.current = conversation.acceptedValues;
            knowledgeRef.current = conversation.knowledge;
            stateVersionRef.current = persisted.stateVersion;
            missionIdRef.current = mission?.id ?? null;
            setGoal(mission?.goal ?? "");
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
      const ready = doc?.querySelector('[data-onirtech-ready="1"]');
      const host = doc?.querySelector("onirtech-template-puzzle");
      const tokenMatches =
        expectedToken === undefined ||
        href.includes(`preview=${encodeURIComponent(expectedToken)}`);
      const revisionMatches =
        expectedRevision === undefined || href.includes(`v=${expectedRevision}`);
      if (
        doc !== null &&
        doc !== undefined &&
        ready !== null &&
        ready !== undefined &&
        host !== null &&
        host !== undefined &&
        tokenMatches &&
        revisionMatches
      ) {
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
    const root = doc.querySelector("onirtech-template-puzzle")?.shadowRoot;
    if (root === null || root === undefined) throw new Error("Shadow DOM indisponible");
    const header = root.querySelector("header")?.innerText ?? "";
    const main = root.querySelector("main")?.innerText ?? "";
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
      addMessage(
        "assistant",
        `Modifications appliquées au lien global pour la surface « ${surface} ».`,
      );
    } catch (error) {
      addMessage(
        "assistant",
        error instanceof Error
          ? `Application impossible : ${error.message}`
          : "Application impossible.",
      );
    } finally {
      setApplying(false);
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
        addMessage("assistant", "Conversation supprimée.");
        await loadConversations();
      }
    } catch (error) {
      addMessage(
        "assistant",
        error instanceof Error
          ? `Suppression impossible : ${error.message}`
          : "Suppression impossible.",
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
    setMessages(normalizePersistedMessages(conversation.messages as ChatMessage[]));
    setRevisions(conversation.revisions as RevisionSnapshot[]);
    setCurrentRevisionId(conversation.currentRevisionId);
    currentParamsRef.current = conversation.acceptedValues;
    knowledgeRef.current = conversation.knowledge;
    stateVersionRef.current = persisted.stateVersion;
    missionIdRef.current = mission?.id ?? null;
    setGoal(mission?.goal ?? "");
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
      addMessage("assistant", "Lien de cette conversation copié.");
    } catch (error) {
      console.error("Copie du lien impossible", error);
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
    if (data.status === "planned") {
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
        }),
      },
      timeouts.verifyMs,
      runAbortRef.current?.signal,
      "observation",
    );
    return (await (await requireOk(response, "observation")).json()) as AgentVerifyOutcome;
  };

  const emit = (event: AgentLoopEvent): void => {
    traceRef.current.push(event);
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
              trace: [...(message.trace ?? []), event],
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
  ): Promise<string | null> => {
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
          }),
        },
        timeouts.explainMs,
        signal,
        "observation",
      );
      if (!response.ok) return null;
      const json = (await response.json()) as { message?: unknown };
      return typeof json.message === "string" && json.message.trim() !== ""
        ? json.message.trim()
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
    addMessage("assistant", "Je décompose la mission en objectifs…");
    try {
      const response = await fetch(`/api/links/${linkId}/agent-poc/decompose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: missionGoal,
          constraints: [],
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
      };
      missionGoalRef.current = missionGoal;
      missionObjectivesRef.current = data.decomposition.objectives;
      missionProgressRef.current = data.missionProgress;
      setMissionObjectivesView(data.decomposition.objectives);
      setMissionProgressView(data.missionProgress);
      setValidationReport(null);
      addMessage(
        "assistant",
        "J’ai découpé la mission en objectifs. Consulte-les dans Objectifs avant de lancer les traitements.",
      );
    } catch (error) {
      addMessage(
        "assistant",
        error instanceof Error
          ? `Je n’ai pas pu décomposer la mission : ${error.message}`
          : "Je n’ai pas pu décomposer la mission.",
      );
    } finally {
      decomposingRef.current = false;
      setDecomposing(false);
    }
  };

  const validateCurrentMission = async (): Promise<void> => {
    if (running || decomposing || coherenceLost || sessionIdRef.current === null) return;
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
    } catch (error) {
      addMessage(
        "assistant",
        error instanceof Error
          ? `Je n’ai pas pu valider la mission : ${error.message}`
          : "Je n’ai pas pu valider la mission.",
      );
    }
  };

  const handleUserTurn = async (): Promise<void> => {
    const request = goal.trim();
    if (running || routing || decomposing || coherenceLost || request === "") return;
    const history = conversationHistory(messages);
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
        addMessage("user", request);
        addMessage("assistant", data.message ?? "Je n’ai pas de réponse.");
        return;
      }
      if (missionStatusRef.current === "completed" || missionStatusRef.current === "cancelled") {
        await startNewMission();
        missionGoalRef.current = request;
        missionStatusRef.current = "active";
      }
      addMessage("user", request);
      if (missionGoalRef.current.trim() === "") missionGoalRef.current = request;
      if (missionObjectivesRef.current.length === 0) {
        await decomposeCurrentMission();
      }
      await executeMission();
    } catch (error) {
      addMessage(
        "assistant",
        error instanceof Error
          ? `Je n’ai pas pu traiter ce message : ${error.message}`
          : "Je n’ai pas pu traiter ce message.",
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
      if (action === "release") {
        leaseTokenRef.current = null;
        leaseRawRef.current = null;
        setLeaseView({ status: "free" });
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
      addMessage(
        "assistant",
        "Impossible de libérer le lease : une autre exécution le détient peut-être déjà.",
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
      addMessage(
        "assistant",
        expiresAt === undefined
          ? "Impossible d’acquérir l’exécution de la mission. Réessaie après rechargement."
          : `Cette mission est déjà en cours d’exécution. Réessaie après ${new Date(expiresAt).toLocaleTimeString()}.`,
      );
      return;
    }
    setRunning(true);
    setMissionPending(null);
    const controller = new AbortController();
    runAbortRef.current = controller;
    cancelRequestedRef.current = false;
    const renewTimer = window.setInterval(() => {
      void leaseRequest("renew", runLeaseId);
    }, LEASE_RENEW_MS);
    const assistant = createMessage("assistant", "", { status: "running", trace: [] });
    activeAssistantRef.current = assistant.id;
    addMessage("user", "Exécuter les objectifs de la mission.");
    setMessages((current) => [...current, assistant]);
    traceRef.current = [];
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
                verify,
                emit,
              },
            });
          },
          checkpoint: async ({ objective, result }) => {
            if (result.status !== "success") throw new Error("Checkpoint sans succès.");
            const lease = await leaseRequest("check", runLeaseId);
            if (lease.ok !== true || lease.held !== true) {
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
              throw new Error(evidenceErrors.map((error) => error.message).join(" ; "));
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
              throw new Error(checkpointErrors.map((error) => error.message).join(" ; "));
            }
            currentParamsRef.current = result.values;
            return checkpoint;
          },
          observe: async () => observeValues(currentParamsRef.current),
          saveProgress: async (nextProgress, budget) => {
            const lease = await leaseRequest("check", runLeaseId);
            if (lease.ok !== true || lease.held !== true) {
              throw new Error("Lease de mission perdu.");
            }
            missionProgressRef.current = nextProgress;
            setMissionProgressView(nextProgress);
            missionAttemptsRef.current = budget.attemptsUsed;
            missionElapsedMsRef.current = budget.elapsedMs;
            missionStatusRef.current = nextProgress.objectives.some((o) => o.status === "running")
              ? "waiting_user"
              : "active";
          },
        },
      );
      if (result.status === "waiting_user" && result.pending !== undefined) {
        missionStatusRef.current = "waiting_user";
        setMissionProgressView(result.progress);
        missionProgressRef.current = result.progress;
        setMissionPending({ ...result.pending, assistantId: assistant.id });
        updateMessage(assistant.id, {
          content: "Mission suspendue : une validation ou une précision est nécessaire.",
          status: "warning",
        });
        return;
      }
      const count = result.progress.objectives.filter((o) => o.status === "satisfied").length;
      const finalMessage =
        result.status === "completed"
          ? `Exécution terminée : ${count} objectif(s) techniquement satisfait(s). Vérifie le résultat dans l’aperçu à droite, puis clique sur Valider pour confirmer.`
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
        ? { ...entry, goal: `${entry.goal}\n\nPrécision utilisateur : ${text}` }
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
      const url = new URL(window.location.href);
      url.searchParams.set("surface", surface);
      url.searchParams.set("session", data.session.id);
      window.history.replaceState(null, "", url);
      missionIdRef.current = "legacy-mission";
      setMessages([
        createMessage(
          "assistant",
          "Nouvelle conversation. Décrivez la modification que vous souhaitez apporter à votre interface.",
        ),
      ]);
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
    historyRef.current = conversationHistory(messages);
    traceRef.current = [];
    const assistant = createMessage("assistant", "", { status: "running", trace: [] });
    activeAssistantRef.current = assistant.id;
    setRunning(true);
    setPendingInteraction(null);
    setInteractionText("");
    setMessages((current) => [...current, createMessage("user", request), assistant]);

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
        addRevision(request, result.values, result.observation.stateHash);
        updateMessage(assistant.id, {
          content: assistantResultMessage(result, request),
          status: "success",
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
        missionStatusRef.current = "paused";
        updateMessage(assistant.id, {
          content: "Je vérifie ce qui a bloqué et je prépare une piste de correction…",
          status: "error",
        });
        const explanation = await explainFailure(
          request,
          result,
          traceRef.current,
          controller.signal,
        );
        if (cancelRequestedRef.current) {
          const restored = await restoreIfCandidateApplied();
          updateMessage(assistant.id, { content: cancelledMessage(), status: "cancelled" });
          if (!restored) setCoherenceLost(true);
          return;
        }
        updateMessage(assistant.id, {
          content: explanation ?? assistantResultMessage(result, request),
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
        const restored = await restoreIfCandidateApplied();
        updateMessage(assistant.id, { content: cancelledMessage(), status: "cancelled" });
        if (!restored) setCoherenceLost(true);
        return;
      }

      const restored = await restoreIfCandidateApplied();
      updateMessage(assistant.id, {
        content: restored
          ? candidateWasApplied
            ? "Je n’ai pas pu terminer cette demande. L’état précédent de l’aperçu a été restauré."
            : "Je n’ai pas pu terminer cette demande. Aucune modification n’a été appliquée."
          : "Je n’ai pas pu terminer cette demande et je ne peux pas garantir la cohérence de l’aperçu. Recharge la page.",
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

  return (
    <main className={styles.shell} data-mobile-tab={mobileTab}>
      <nav className={styles.mobileTabs} aria-label="Vue de l’assistant">
        <button
          type="button"
          data-active={mobileTab === "chat"}
          onClick={() => setMobileTab("chat")}
        >
          Conversation
        </button>
        <button
          type="button"
          data-active={mobileTab === "preview"}
          onClick={() => setMobileTab("preview")}
        >
          Aperçu
        </button>
      </nav>
      <aside className={styles.panel}>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>ASSISTANT D’ÉDITION</span>
            <strong>{label}</strong>
            <span className={styles.hint}>
              Brouillon d’aperçu · rien n’est publié automatiquement
            </span>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.historyButton}
              onClick={() => void startNewConversation()}
              disabled={running}
            >
              Nouvelle conversation
            </button>
            <button
              type="button"
              className={styles.historyButton}
              onClick={() => void loadConversations()}
            >
              Conversations
            </button>
            <button
              type="button"
              className={styles.historyButton}
              onClick={() => setHistoryOpen(true)}
            >
              Historique
            </button>
          </div>
        </header>

        {coherenceLost ? (
          <p className={styles.warning}>
            La cohérence de l’aperçu n’est plus garantie. Recharge la page.
          </p>
        ) : null}

        <div className={styles.chat} aria-live="polite">
          {messages.map((message) => (
            <article key={message.id} className={styles.message} data-role={message.role}>
              <span className={styles.messageRole}>
                {message.role === "user" ? "Vous" : "Assistant"}
              </span>
              {message.trace !== undefined && message.trace.length > 0 ? (
                <details className={styles.trace}>
                  <summary>Détails de l’exécution · {assistantTraceSummary(message)}</summary>
                  <div className={styles.traceList}>
                    {message.trace.map((event) => (
                      <div
                        key={`${message.id}-${event.phase}-${event.title}-${event.attempt ?? ""}-${event.stepId ?? ""}-${event.detail ?? ""}`}
                        className={styles.traceEntry}
                        data-status={event.status}
                      >
                        <span>{event.phase}</span>
                        <strong>{event.title}</strong>
                        {event.detail === undefined ? null : <p>{event.detail}</p>}
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
              {message.content === "" ? (
                <p className={styles.thinking}>
                  {message.status === "running" ? "Je travaille sur votre demande…" : "…"}
                </p>
              ) : (
                <p>{message.content}</p>
              )}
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

        <section className={styles.missionCard}>
          <div className={styles.missionHeader}>
            <strong>Mission</strong>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.historyButton}
                disabled={running || decomposing || coherenceLost}
                onClick={() => void decomposeCurrentMission()}
              >
                {decomposing ? "Décomposition…" : "Décomposer"}
              </button>
              <button
                type="button"
                className={styles.historyButton}
                disabled={
                  running ||
                  decomposing ||
                  coherenceLost ||
                  missionObjectivesView.length === 0 ||
                  missionProgressView === undefined
                }
                onClick={() => void executeMission()}
              >
                Exécuter
              </button>
              <button
                type="button"
                className={styles.historyButton}
                disabled={
                  running || decomposing || coherenceLost || missionObjectivesView.length === 0
                }
                onClick={() => void validateCurrentMission()}
              >
                Valider
              </button>
            </div>
          </div>
          {leaseView.status === "free" ? null : (
            <div className={styles.leaseInfo} data-status={leaseView.status}>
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
            </div>
          )}
          {missionObjectivesView.length === 0 ? (
            <p className={styles.objectiveEmpty}>Aucun objectif pour le moment.</p>
          ) : (
            <div className={styles.objectiveList}>
              {missionObjectivesView.map((objective) => {
                const state = missionProgressView?.objectives.find(
                  (entry) => entry.key === objective.key,
                );
                return (
                  <article
                    key={objective.key}
                    className={styles.objective}
                    data-status={state?.status ?? "pending"}
                  >
                    <strong>{objective.title}</strong>
                    <p>{objective.goal}</p>
                    <span>{state?.status ?? "pending"}</span>
                    {state?.revisionId === undefined ? null : (
                      <em>Révision : {state.revisionId}</em>
                    )}
                    {state?.evidence === undefined || state.evidence.length === 0 ? null : (
                      <em>{state.evidence.length} preuve(s)</em>
                    )}
                    {state?.status === "accepted_with_gaps" ||
                    state?.status === "blocked" ||
                    state?.status === "failed" ? (
                      <button
                        type="button"
                        className={styles.historyButton}
                        disabled={running || decomposing || coherenceLost}
                        onClick={() => void retryObjective(objective.key)}
                      >
                        Réessayer
                      </button>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
          {validationReport === null ? null : (
            <section className={styles.validationReport}>
              <strong>Validation : {validationReport.status}</strong>
              <div className={styles.validationCriteria}>
                {validationReport.criteria.map((criterion) => (
                  <div key={criterion.id} data-status={criterion.status}>
                    <span>{criterion.status}</span>
                    <p>{criterion.label}</p>
                    {criterion.detail === undefined ? null : <em>{criterion.detail}</em>}
                  </div>
                ))}
              </div>
              {validationReport.gaps.length === 0 ? null : (
                <div>
                  <strong>Écarts</strong>
                  <ul>
                    {validationReport.gaps.map((gap) => (
                      <li key={gap}>{gap}</li>
                    ))}
                  </ul>
                </div>
              )}
              {validationReport.corrections.length === 0 ? null : (
                <div>
                  <strong>Corrections proposées</strong>
                  <ul>
                    {validationReport.corrections.map((correction) => (
                      <li key={correction.title}>
                        {correction.title} — {correction.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </section>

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
              <button type="button" className={styles.close} onClick={() => setHistoryOpen(false)}>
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
          <button
            type="button"
            className={styles.applyButton}
            disabled={applying || running || sessionId === null || coherenceLost}
            onClick={() => void applyConversationGlobally()}
          >
            {applying ? "Application…" : "Appliquer"}
          </button>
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
  );
}
