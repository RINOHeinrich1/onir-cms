"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type DecisionGuidanceAction,
  decisionGuidanceFor,
} from "@/application/use-cases/project-creation/decision-guidance";
import type { RepairFailureAnalysis } from "@/domain/project-ai-repair";
import { VISUAL_NOTE } from "@/domain/project-bundle/creation-capabilities";
import type {
  CreationReadiness,
  CreationReadinessStatus,
  RequirementGap,
} from "@/domain/project-bundle/creation-requirements";
import { GUIDED_MESSAGE, type GuidedDraft } from "@/domain/project-bundle/guided-creation";
import type { MonitoringSummary } from "@/domain/project-bundle/project-monitoring";
import type { ProgressAction } from "@/domain/project-creation-progress";
import { GuidedPanel } from "./GuidedPanel";
import { MonitoringEditor } from "./MonitoringEditor";
import { ProjectTimeline, useProjectTimeline } from "./ProjectTimeline";
import { SavedHistory } from "./SavedHistory";

type QuestionOption = { id: string; label: string };
type Question = {
  id: string;
  question: string;
  affects: string;
  why: string;
  options?: readonly QuestionOption[];
};
type Framing = {
  transferModelRef?: string;
  intentions: readonly string[];
  assumptions: readonly string[];
  openQuestions: readonly Question[];
  unsupportedPromises: readonly { requested: string; reason: string }[];
  feasibility: string;
  resourceIntents: readonly { ref: string; kind: string; label: string; description?: string }[];
  decisions: readonly Record<string, unknown>[];
  criteria: {
    surface: "page" | "widget";
    identificationMode: string;
    requiredCapabilities: readonly string[];
    requiredContracts: readonly { key: string; version: number; provider: string }[];
  };
};
type TemplateOption = {
  publisherId: string;
  key: string;
  version: string;
  name: string;
  description: string;
  state: string;
  selectable: boolean;
  installationRequired: boolean;
  selectableHint: string | null;
};
type TemplateOptionsPage = {
  returned: number;
  total: number;
  pageSize: number;
  hasMore: boolean;
  nextCursor: string | null;
  versions?: "latest" | "all";
};
type Choice = { key: string; subject: string; options: { action: string; label: string }[] };
export type CreationState = {
  reviewChanged?: boolean;
  flowId: string;
  stateToken: string;
  status: string;
  request: string;
  useExistingResources: boolean;
  readiness?: CreationReadiness | null;
  revision: null | {
    id: string;
    number: number;
    status: string;
    brief: {
      name: string;
      objective: string;
      audience: string;
      requestedCapabilities?: readonly string[];
    };
    framing: Framing;
    changes: readonly { kind: string; path: string; action: string }[];
    guided?: GuidedDraft | undefined;
    templateOptions: readonly TemplateOption[];
    templateOptionsPage?: TemplateOptionsPage;
    reviewCapabilities?: boolean;
    nativeRendering: { available: boolean; reason: string | null };
  };
  composition: null | {
    ready: boolean;
    rendering: "template" | "native" | null;
    template: null | { publisherId: string; key: string; version: string };
    blockers: readonly string[];
    monitoring?: MonitoringSummary;
    collectionOptions?: readonly { key: string; label: string }[];
    retryDraft?: boolean;
    resources: {
      models: readonly string[];
      views: readonly string[];
      reusedModels: readonly string[];
      displays?: readonly string[];
      receives?: readonly string[];
    };
  };
  plan: null | {
    status: "choices_required" | "plan_ready";
    choices: readonly Choice[];
    summary: readonly string[];
  };
  project: null | {
    id: string;
    previewPath: string;
    configurationPath: string;
    activationPath: string;
  };
};
type RenderingSelection =
  | { mode: "native" }
  | { mode: "template"; publisherId: string; key: string; version: string }
  | null;

function savedRendering(state: CreationState): RenderingSelection {
  const composition = state.composition;
  if (composition?.rendering === "native") return { mode: "native" };
  if (composition?.rendering === "template" && composition.template)
    return { mode: "template", ...composition.template };
  return state.revision?.guided?.presentation?.rendering ?? null;
}

function sameRendering(left: RenderingSelection, right: RenderingSelection): boolean {
  if (!left || !right || left.mode !== right.mode) return false;
  return (
    left.mode === "native" ||
    (right.mode === "template" &&
      left.publisherId === right.publisherId &&
      left.key === right.key &&
      left.version === right.version)
  );
}

const RESOURCE_KIND_LABEL: Record<string, string> = {
  model: "Modèle de données",
  business_view: "Vue métier",
};
const DECISION_LABEL: Record<string, string> = {
  set_identification_mode: "Mode d'accès",
  set_model_ownership: "Propriété des données",
  set_registration_policy: "Sécurité des comptes",
  set_profile_model: "Modèle de profil",
};
function decisionText(decision: Record<string, unknown>): string {
  const kind = String(decision.kind ?? "");
  if (kind === "set_identification_mode")
    return `${DECISION_LABEL[kind]} : ${String(decision.surface)} → ${String(decision.identificationMode)}`;
  if (kind === "set_model_ownership")
    return `${DECISION_LABEL[kind]} : ${String(decision.modelRef)} → ${decision.ownershipPolicy === "owner" ? "privé par utilisateur" : "partagé"}`;
  if (kind === "set_registration_policy")
    return `${DECISION_LABEL[kind]} : approbation ${decision.approvalRequired ? "requise" : "non requise"}, double authentification ${decision.twoFactorRequired ? "requise" : "non requise"}`;
  if (kind === "set_profile_model") return `${DECISION_LABEL[kind]} : ${String(decision.modelRef)}`;
  return "Décision de cadrage";
}
function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `r2-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function ProjectCreationWizard({
  initialFlowId,
  guided = false,
}: {
  initialFlowId: string | null;
  guided?: boolean;
}) {
  const [panel, setPanel] = useState(true);

  const [edits, setEdits] = useState<Record<string, string> | null>(null);
  const mode = guided ? "" : "&mode=classic";
  const router = useRouter();
  const timeline = useProjectTimeline();
  const [flowId, setFlowId] = useState<string | null>(initialFlowId);
  const [state, setState] = useState<CreationState | null>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const turns = state?.revision?.guided?.turns;
  useEffect(() => {
    const el = historyRef.current;
    if (el && turns?.length) el.scrollTop = el.scrollHeight;
  }, [turns]);
  const [viewStep, setViewStep] = useState<"describe" | "prepare" | "create">("describe");
  const [request, setRequest] = useState("");
  const [useExistingResources, setUseExistingResources] = useState(false);
  const [retryAnalysis, setRetryAnalysis] = useState(false);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [repairFailure, setRepairFailure] = useState<RepairFailureAnalysis | null>(null);
  const [lastRetry, setLastRetry] = useState<{
    path: ProgressAction;
    body: Record<string, unknown>;
    label: string;
  } | null>(null);
  const [orientation, setOrientation] = useState<string | null>(null);
  const [selectedRendering, setSelectedRendering] = useState<RenderingSelection>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [acceptedDeferred, setAcceptedDeferred] = useState(false);
  const [choiceActions, setChoiceActions] = useState<Record<string, string>>({});
  const [confirmedToken, setConfirmedToken] = useState<string | null>(null);
  const matchesComposition =
    !!state?.composition && sameRendering(selectedRendering, savedRendering(state));
  const preservePresentation = !!(
    state?.composition?.ready &&
    state.composition.rendering === "template" &&
    selectedRendering?.mode === "template" &&
    !matchesComposition
  );
  const monitoring = state?.composition?.monitoring;
  const pendingTransfer = monitoring?.transferRequired && !monitoring.transfer;
  const destination = useRef<HTMLInputElement>(null);
  const confirmedPlan = matchesComposition && state !== null && confirmedToken === state.stateToken;
  const [pendingFlows, setPendingFlows] = useState<readonly { flowId: string; title: string }[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [templateOptions, setTemplateOptions] = useState<readonly TemplateOption[]>([]);
  const [templatePageInfo, setTemplatePageInfo] = useState<TemplateOptionsPage | null>(null);
  const [templateCursors, setTemplateCursors] = useState<(string | null)[]>([null]);
  const [templatePageIndex, setTemplatePageIndex] = useState(0);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [latestVersionsOnly, setLatestVersionsOnly] = useState(true);
  const keyRef = useRef<{ body: string; key: string } | null>(null);
  const loadedFlowRef = useRef<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: réinitialise la pagination à chaque révision/confirmation
  useEffect(() => {
    const revision = state?.revision;
    if (!revision) {
      setTemplateOptions([]);
      setTemplatePageInfo(null);
      setTemplateCursors([null]);
      setTemplatePageIndex(0);
      setLatestVersionsOnly(true);
      setRepairFailure(null);
      setLastRetry(null);
      return;
    }
    setTemplateOptions(revision.templateOptions);
    setTemplatePageInfo(revision.templateOptionsPage ?? null);
    setTemplateCursors([null]);
    setTemplatePageIndex(0);
    setLatestVersionsOnly((revision.templateOptionsPage?.versions ?? "latest") === "latest");
    setRepairFailure(null);
    setLastRetry(null);
  }, [state?.revision?.id, state?.revision?.number, state?.revision?.status]);

  const activeStep = useMemo<"describe" | "prepare" | "create">(() => {
    if (state?.project) return "create";
    if (
      state?.revision &&
      (state.revision.status === "confirmed" || state.composition || state.plan)
    )
      return "create";
    if (state?.revision) return "prepare";
    return viewStep === "create" ? "prepare" : viewStep;
  }, [state, viewStep]);

  async function readError(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as {
        error?: string;
        code?: string;
        repair?: RepairFailureAnalysis;
      };
      setRepairFailure(body.repair ?? null);
      // Une erreur réseau ou un 502 générique ne doit jamais renouveler la clé.
      if (body.code === "invalid_project_framing") {
        keyRef.current = null;
        setRetryAnalysis(true);
        setFlowId(null);
        setState(null);
        setViewStep("describe");
        if (flowId)
          router.replace(guided ? "/projets/nouveau" : "/projets/nouveau?mode=classic", {
            scroll: false,
          });
      }
      return body.error ?? "L'opération n'a pas abouti. Veuillez réessayer.";
    } catch {
      return "L'opération n'a pas abouti. Veuillez réessayer.";
    }
  }

  async function loadFlow(id: string): Promise<void> {
    setLoading(true);
    setLoadingLabel("Reprise du parcours…");
    setError(null);
    try {
      const response = await timeline.tracked(
        "read",
        `/api/project-creations/${encodeURIComponent(id)}`,
        {
          cache: "no-store",
          credentials: "same-origin",
        },
      );
      if (!response.ok) {
        setError(await readError(response));
        return;
      }
      const next = (await response.json()) as CreationState;
      setRepairFailure(null);
      setLastRetry(null);
      setState(next);
      setAcceptedDeferred(false);
      setConfirmedToken(null);
      setChoiceActions({});
      setEdits(null);
      setSelectedRendering(savedRendering(next));
      setFlowId(next.flowId);
      setRequest(next.request);
      setUseExistingResources(next.useExistingResources === true);
      setRetryAnalysis(false);
      setOrientation(null);
      if (next.project) setViewStep("create");
      else if (next.revision) setViewStep("prepare");
    } catch {
      setError("Impossible de reprendre le parcours pour le moment.");
    } finally {
      setLoading(false);
      setLoadingLabel(null);
    }
  }
  async function loadTemplatePage(
    cursor: string | null,
    versions: "latest" | "all",
  ): Promise<void> {
    if (!state?.flowId) return;
    setTemplateLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ versions });
      if (cursor !== null) params.set("cursor", cursor);
      const response = await fetch(
        `/api/project-creations/${encodeURIComponent(state.flowId)}/templates?${params.toString()}`,
        { cache: "no-store", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await readError(response));
        return;
      }
      const payload = (await response.json()) as {
        options: readonly TemplateOption[];
        page: TemplateOptionsPage;
      };
      setTemplateOptions(payload.options);
      setTemplatePageInfo(payload.page);
    } catch {
      setError("Impossible de charger la page suivante des modèles visuels.");
    } finally {
      setTemplateLoading(false);
    }
  }

  async function nextTemplatePage(): Promise<void> {
    const nextCursor = templatePageInfo?.nextCursor;
    if (!nextCursor || templateLoading) return;
    const nextIndex = templatePageIndex + 1;
    const nextCursors = [...templateCursors];
    nextCursors[nextIndex] = nextCursor;
    setTemplateCursors(nextCursors);
    setTemplatePageIndex(nextIndex);
    await loadTemplatePage(nextCursor, latestVersionsOnly ? "latest" : "all");
  }

  async function previousTemplatePage(): Promise<void> {
    if (templatePageIndex === 0 || templateLoading) return;
    const previousIndex = templatePageIndex - 1;
    setTemplatePageIndex(previousIndex);
    await loadTemplatePage(
      templateCursors[previousIndex] ?? null,
      latestVersionsOnly ? "latest" : "all",
    );
  }

  async function toggleLatestVersions(next: boolean): Promise<void> {
    if (templateLoading) return;
    setLatestVersionsOnly(next);
    setTemplateCursors([null]);
    setTemplatePageIndex(0);
    await loadTemplatePage(null, next ? "latest" : "all");
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reprise initiale unique contrôlée par ref
  useEffect(() => {
    if (initialFlowId && loadedFlowRef.current !== initialFlowId) {
      loadedFlowRef.current = initialFlowId;
      void loadFlow(initialFlowId);
    }
  }, [initialFlowId]);

  useEffect(() => {
    if (initialFlowId) return;
    const controller = new AbortController();
    void fetch("/api/project-creations", {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { flows: { flowId: string; title: string }[] };
        if (!controller.signal.aborted) setPendingFlows(body.flows);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [initialFlowId]);

  async function post(
    path: ProgressAction,
    body: Record<string, unknown> = {},
    label = "Traitement…",
    expectedState = state?.stateToken,
  ): Promise<CreationState | null> {
    if (!flowId || !expectedState) return null;
    setLoading(true);
    setLoadingLabel(label);
    setError(null);
    setRepairFailure(null);
    setLastRetry(path === "commit" ? null : { path, body, label });
    try {
      const response = await timeline.tracked(
        path,
        `/api/project-creations/${encodeURIComponent(flowId)}/${path}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ ...body, expectedState }),
        },
      );
      if (!response.ok) {
        const message = await readError(response);
        if (response.status === 409) await loadFlow(flowId);
        setError(message);
        return null;
      }
      const next = (await response.json()) as CreationState;
      setState(next);
      setSelectedRendering(savedRendering(next));
      setEdits(null);
      setConfirmedToken(null);
      setAcceptedDeferred(false);
      setChoiceActions({});
      return next;
    } catch {
      setError("Le serveur n'a pas répondu. Rechargez le parcours pour reprendre sans doublon.");
      return null;
    } finally {
      setLoading(false);
      setLoadingLabel(null);
    }
  }

  async function retryWithRepair(): Promise<void> {
    if (!lastRetry) return;
    await post(
      lastRetry.path,
      {
        ...lastRetry.body,
        manualRetry: true,
        maxAttempts,
      },
      lastRetry.label,
    );
  }

  async function journalText(): Promise<string | null> {
    if (!flowId) return null;
    const response = await fetch(`/api/project-creations/${encodeURIComponent(flowId)}/journal`, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return null;
    return response.text();
  }
  async function copyJournal(): Promise<void> {
    const text = await journalText();
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Journal JSON copié.");
    } catch {
      setMessage("Copie impossible : utilisez le téléchargement.");
    }
  }
  async function downloadJournal(): Promise<void> {
    const text = await journalText();
    if (text === null || !flowId) return;
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `journal-creation-${flowId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function startFlow(event?: React.FormEvent): Promise<void> {
    event?.preventDefault();
    if (flowId && state && !state.revision) {
      await post("resume", { maxAttempts }, "Reprise de l’analyse…");
      return;
    }
    const text = request.trim();
    if (text.length < 5) {
      setError("Décrivez votre besoin en quelques phrases.");
      return;
    }
    setLoading(true);
    setLoadingLabel("Analyse de votre besoin…");
    setError(null);
    try {
      const body = JSON.stringify({
        request: text,
        ...(orientation === null ? {} : { orientation }),
        useExistingResources,
        maxAttempts,
      });
      if (keyRef.current?.body !== body) keyRef.current = { body, key: newIdempotencyKey() };
      const response = await timeline.tracked("describe", "/api/project-creations", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": keyRef.current.key },
        credentials: "same-origin",
        body,
      });
      if (!response.ok) {
        setError(await readError(response));
        return;
      }
      const next = (await response.json()) as CreationState;
      setState(next);
      setFlowId(next.flowId);
      loadedFlowRef.current = next.flowId;
      setViewStep("prepare");
      router.replace(`/projets/nouveau?parcours=${next.flowId}${mode}`, { scroll: false });
    } catch {
      setError("Le serveur n'a pas répondu. Réessayez : le parcours ne sera pas dupliqué.");
    } finally {
      setLoading(false);
      setLoadingLabel(null);
    }
  }

  async function sendAnswer(questionId: string): Promise<void> {
    if (!state?.revision) return;
    const answer = (answers[questionId] ?? "").trim();
    if (answer.length < 1) {
      setError("Saisissez votre réponse.");
      return;
    }
    const next = await post(
      "answers",
      { expectedRevision: state.revision.number, questionId, answer, maxAttempts },
      "Prise en compte de votre réponse…",
    );
    if (next) setAnswers((current) => ({ ...current, [questionId]: "" }));
  }
  async function chooseOption(questionId: string, optionId: string): Promise<void> {
    if (!state?.revision) return;
    const next = await post(
      "select",
      { expectedRevision: state.revision.number, questionId, optionId },
      "Mise à jour du cadrage…",
    );
    if (next) setAnswers({});
  }
  async function selectRendering(value: NonNullable<RenderingSelection>) {
    if (!guided || state?.revision?.status !== "proposed") {
      setSelectedRendering(value);
      return;
    }
    if (edits) {
      setError("Enregistrez ou annulez les textes en cours avant de changer de modèle.");
      return;
    }
    if (sameRendering(value, state.revision.guided?.presentation?.rendering ?? null)) return;
    const prior = state.revision.guided?.presentation;
    if (
      prior &&
      Object.keys(prior.values).length &&
      !window.confirm(
        "Changer de présentation remplacera les textes personnalisés de ce modèle. Continuer ?",
      )
    )
      return;
    await post(
      "select",
      { expectedRevision: state.revision.number, presentation: value, values: {} },
      "Vérification de la présentation…",
    );
  }
  async function confirmRevision(): Promise<void> {
    if (!state?.revision) return;
    const deferred = state.revision.framing.unsupportedPromises;
    if (state.revision.framing.feasibility === "partial" && !acceptedDeferred) {
      setError("Acceptez explicitement les fonctionnalités différées avant de confirmer.");
      return;
    }
    await post(
      "confirm-revision",
      {
        revisionId: state.revision.id,
        expectedRevision: state.revision.number,
        ...(state.revision.framing.feasibility === "partial"
          ? { acceptedDeferred: deferred.map((entry) => entry.requested) }
          : {}),
      },
      "Confirmation du cadrage…",
    );
  }
  async function composeAndPrepare(collectionTarget?: string, recheck = false): Promise<void> {
    if (!state?.revision || selectedRendering === null) {
      setError("Choisissez le rendu de votre projet : rendu natif ou modèle visuel.");
      return;
    }
    const composed = await post(
      "compose",
      {
        revisionId: state.revision.id,
        rendering: selectedRendering,
        maxAttempts,
        ...(preservePresentation || recheck ? { reusePreparation: true } : {}),
        ...(collectionTarget
          ? { collectionTarget }
          : matchesComposition && state.composition?.retryDraft
            ? { manualRetry: true }
            : {}),
      },
      "Préparation du projet…",
    );
    if (
      composed?.composition?.ready &&
      !(
        composed.composition.monitoring?.transferRequired &&
        !composed.composition.monitoring.transfer
      )
    )
      await post("resolve", { choices: [] }, "Vérification des dépendances…", composed.stateToken);
  }
  async function adjust(adjustment: Record<string, unknown>) {
    if (!matchesComposition || !selectedRendering || !state?.revision) return;
    setConfirmedToken(null);
    const next = await post(
      "compose",
      { revisionId: state.revision.id, rendering: selectedRendering, adjustment },
      "Vérification de la modification…",
    );
    if (
      next?.composition?.ready &&
      !(next.composition.monitoring?.transferRequired && !next.composition.monitoring.transfer)
    )
      await post("resolve", { choices: [] }, "Mise à jour du récapitulatif…", next.stateToken);
  }
  async function submitChoices(): Promise<void> {
    if (!state?.plan) return;
    const choices = state.plan.choices.map((choice) => ({
      key: choice.key,
      action: choiceActions[choice.key] ?? choice.options[0]?.action ?? "",
    }));
    await post("resolve", { choices }, "Validation des choix…");
  }
  async function commit(): Promise<void> {
    if (!confirmedPlan) {
      setError("Confirmez explicitement le récapitulatif avant de créer le projet.");
      return;
    }
    await post(
      "commit",
      monitoring?.transfer ? { destination: destination.current?.value.trim() ?? "" } : {},
      "Création de votre projet…",
    );
  }
  function resetToDescribe(): void {
    setAnswers({});
    setEdits(null);
    timeline.reset();
    keyRef.current = null;
    setRetryAnalysis(false);
    setUseExistingResources(false);
    loadedFlowRef.current = null;
    setFlowId(null);
    setState(null);
    setSelectedRendering(null);
    setAcceptedDeferred(false);
    setChoiceActions({});
    setConfirmedToken(null);
    setViewStep("describe");
    setError(null);
    router.replace(guided ? "/projets/nouveau" : "/projets/nouveau?mode=classic", {
      scroll: false,
    });
  }

  const revision = state?.revision;
  const framing = revision?.framing;
  const partial = framing?.feasibility === "partial";
  const serverReadiness = state?.readiness ?? null;
  const readiness: CreationReadiness | null =
    serverReadiness !== null &&
    partial &&
    acceptedDeferred &&
    serverReadiness.requiresDeferredAcceptance
      ? (() => {
          const missing = serverReadiness.missing.filter(
            (gap) => gap.code !== "requirement.deferred_acceptance",
          );
          const canConfirm =
            serverReadiness.status !== "blocked" &&
            serverReadiness.contradictions.length === 0 &&
            serverReadiness.openQuestions === 0 &&
            missing.length === 0;
          return {
            ...serverReadiness,
            missing,
            canConfirm,
            next:
              serverReadiness.next?.code === "requirement.deferred_acceptance"
                ? (serverReadiness.contradictions[0] ?? missing[0] ?? null)
                : serverReadiness.next,
            status:
              canConfirm && serverReadiness.status === "needs_information"
                ? "ready_to_confirm"
                : serverReadiness.status,
          };
        })()
      : serverReadiness;
  const readinessStatus: CreationReadinessStatus | null = readiness?.status ?? null;
  const readinessGaps: readonly RequirementGap[] = readiness
    ? [...readiness.contradictions, ...readiness.missing]
    : [];
  const canConfirm =
    readiness !== null
      ? readiness.canConfirm
      : revision !== null &&
        revision !== undefined &&
        revision.status === "proposed" &&
        (framing?.openQuestions.length ?? 0) === 0 &&
        (!partial || acceptedDeferred);
  const canPrepare = readiness !== null ? readiness.canPrepare : revision?.status === "confirmed";
  function applyGuidanceAction(action: DecisionGuidanceAction, parameter?: string): void {
    if (action.code === "decision.accept_deferred") {
      setAcceptedDeferred(true);
      return;
    }
    if (action.code === "decision.answer_question" && parameter !== undefined && parameter !== "") {
      setViewStep("prepare");
      document.getElementById(`project-ai-answer-${parameter}`)?.focus();
      return;
    }
    setAnswers((current) => ({ ...current, [GUIDED_MESSAGE]: action.label }));
  }

  const presentation = revision?.guided?.presentation;
  const renderings = revision ? (
    <>
      {" "}
      <p>
        Le rendu natif crée un assistant simple ONIR-CMS sans modèle visuel. Un modèle visuel permet
        une présentation personnalisée ; un widget nécessite un modèle visuel.
      </p>
      <fieldset className="project-ai-options" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend>Choix du rendu</legend>
        <label className="project-ai-version-option">
          <input
            type="checkbox"
            checked={latestVersionsOnly}
            disabled={loading || templateLoading}
            onChange={(event) => void toggleLatestVersions(event.target.checked)}
          />{" "}
          Afficher uniquement les dernières versions des templates de même nom
        </label>
        {templateOptions.map((template) => {
          const selected =
            selectedRendering?.mode === "template" &&
            selectedRendering.key === template.key &&
            selectedRendering.publisherId === template.publisherId &&
            selectedRendering.version === template.version;
          return (
            <button
              key={`${template.publisherId}/${template.key}@${template.version}`}
              type="button"
              className="project-ai-option"
              aria-pressed={selected}
              disabled={!template.selectable || loading || templateLoading}
              onClick={() => {
                setConfirmedToken(null);
                void selectRendering({
                  mode: "template",
                  publisherId: template.publisherId,
                  key: template.key,
                  version: template.version,
                });
              }}
            >
              <span>
                <strong>
                  {template.name} ({template.version})
                </strong>
                <small>{template.description || "Modèle visuel disponible"}</small>
                <small>
                  {template.state}
                  {template.selectableHint ? ` — ${template.selectableHint}` : ""}
                  {template.installationRequired && template.selectable
                    ? " — installation explicite au moment de la création"
                    : ""}
                </small>
              </span>
            </button>
          );
        })}
        {templatePageInfo && templatePageInfo.total > templatePageInfo.pageSize ? (
          <nav className="project-ai-pagination" aria-label="Pagination des modèles visuels">
            <button
              type="button"
              className="btn ghost"
              disabled={loading || templateLoading || templatePageIndex === 0}
              onClick={() => void previousTemplatePage()}
            >
              Précédent
            </button>
            <span>
              Page {templatePageIndex + 1} sur{" "}
              {Math.max(1, Math.ceil(templatePageInfo.total / templatePageInfo.pageSize))} —{" "}
              {templatePageInfo.total} modèles
            </span>
            <button
              type="button"
              className="btn ghost"
              disabled={loading || templateLoading || !templatePageInfo.hasMore}
              onClick={() => void nextTemplatePage()}
            >
              Suivant
            </button>
          </nav>
        ) : null}
        <button
          type="button"
          className="project-ai-option"
          aria-pressed={selectedRendering?.mode === "native"}
          disabled={!revision.nativeRendering.available || loading}
          onClick={() => {
            setConfirmedToken(null);
            void selectRendering({ mode: "native" });
          }}
        >
          <span>
            <strong>Rendu natif ONIR-CMS (sans modèle visuel)</strong>
            <small>
              {revision.nativeRendering.available
                ? "Assistant simple avec le rendu natif, sans installation de Starter."
                : (revision.nativeRendering.reason ?? "Indisponible pour ce besoin.")}
            </small>
          </span>
        </button>
      </fieldset>
    </>
  ) : null;
  const journal = (
    <>
      <details>
        <summary>Réglages de génération</summary>{" "}
        <label className="project-ai-field">
          <span>Effort de correction automatique de l’IA</span>
          <select
            value={maxAttempts}
            onChange={(event) => setMaxAttempts(Number(event.target.value))}
            disabled={loading}
          >
            <option value={3}>Minimum · 3 essais (par défaut)</option>
            <option value={5}>Équilibré · 5 essais</option>
            <option value={8}>Approfondi · 8 essais</option>
          </select>
          <small>
            Ce maximum inclut le premier appel et les corrections automatiques. Une relance manuelle
            ouvre un nouveau cycle et peut consommer des tokens.
          </small>
        </label>
      </details>{" "}
      <ProjectTimeline runs={timeline.runs} />
      {flowId && <SavedHistory key={flowId} flowId={flowId} />}
      {flowId ? (
        <div className="project-ai-actions">
          <button type="button" className="btn ghost" onClick={() => void copyJournal()}>
            Copier le journal JSON
          </button>
          <button type="button" className="btn ghost" onClick={() => void downloadJournal()}>
            Télécharger le journal JSON
          </button>
          {message ? <span role="status">{message}</span> : null}
        </div>
      ) : null}
    </>
  );
  const pendingQuestion = framing?.openQuestions[0];
  const free = answers[GUIDED_MESSAGE] ?? "";
  return (
    <div className={guided ? "project-ai-page guided-page" : "project-ai-page"}>
      <header className="project-ai-header">
        <p>Création assistée ONIR-CMS</p>
        <h1>Créer mon projet avec l’IA</h1>
        <p>
          Décrivez votre besoin en langage naturel. Vous gardez le contrôle : aucune création n’a
          lieu avant votre confirmation finale.
        </p>
        <p>
          Vous avez déjà un projet portable ?{" "}
          <Link href="/liens/importer">Réutiliser un projet existant</Link>
        </p>
        <div className="project-ai-actions">
          {guided && (
            <button
              type="button"
              aria-expanded={panel}
              className="btn ghost"
              onClick={() => setPanel(!panel)}
            >
              Mon projet
            </button>
          )}
          <Link
            href={
              "/projets/nouveau?mode=" +
              (guided ? "classic" : "guide") +
              (flowId ? "&parcours=" + flowId : "")
            }
          >
            {guided ? "Parcours classique" : "Discussion guidée"}
          </Link>
        </div>
      </header>
      <div className={guided && panel ? "guide-grid" : ""}>
        {guided ? (
          <GuidedPanel
            state={state}
            journal={journal}
            pending={loading}
            show={panel}
            close={() => setPanel(false)}
            onAction={applyGuidanceAction}
          />
        ) : (
          <>
            {" "}
            <nav aria-label="Étapes de création du projet">
              <ol className="project-ai-steps">
                <li aria-current={activeStep === "describe" ? "step" : undefined}>
                  A. Décrire mon besoin
                </li>
                <li aria-current={activeStep === "prepare" ? "step" : undefined}>
                  B. Préparer mon projet
                </li>
                <li aria-current={activeStep === "create" ? "step" : undefined}>
                  C. Créer mon projet
                </li>
              </ol>
            </nav>
            {journal}
          </>
        )}
        <div className="guide-thread">
          {guided && state?.request && (
            <div ref={historyRef} className="guide-turns">
              <p className="guide-user">{state.request}</p>
              {revision?.guided?.turns.map((turn, i, all) => (
                <div
                  key={JSON.stringify([
                    turn,
                    all.slice(0, i).filter((t) => t.answer === turn.answer).length,
                  ])}
                >
                  <p>{turn.question}</p>
                  <p className="guide-user">{turn.answer}</p>
                </div>
              ))}
            </div>
          )}
          <div aria-live="polite" className={error ? "project-ai-error" : undefined}>
            {error ? <p role="alert">{error}</p> : null}
            {state?.reviewChanged && (
              <p role="status">
                Le récapitulatif précédent ne peut plus être confirmé. Votre préparation est
                conservée. Vérifiez à nouveau le plan avant de créer le projet.
              </p>
            )}
            {repairFailure !== null ? (
              <section className="project-ai-repair" aria-label="Analyse de l’échec">
                <h3>Analyse de l’échec</h3>
                <p>{repairFailure.summary}</p>
                {repairFailure.rootCauses.map((cause) => (
                  <p key={`${cause.category}:${cause.cause}`}>
                    <strong>{cause.category} :</strong> {cause.cause}
                  </p>
                ))}
                <p>
                  <strong>À faire au prochain essai :</strong>{" "}
                  {repairFailure.mustDoOnRetry.join(" ")}
                </p>
                <p>
                  <strong>À éviter :</strong> {repairFailure.mustNotDoOnRetry.join(" ")}
                </p>
                {lastRetry !== null ? (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={loading}
                    onClick={() => void retryWithRepair()}
                  >
                    {lastRetry?.path === "compose"
                      ? "Régénérer (appel IA payant)"
                      : "Réessayer en tenant compte de l’analyse"}
                  </button>
                ) : null}
              </section>
            ) : null}
          </div>
          {loading && !timeline.runs.length ? (
            <p role="status" className="project-ai-alert">
              {loadingLabel ?? "Traitement…"}
            </p>
          ) : null}

          {activeStep === "describe" ? (
            <section className="project-ai-card" aria-labelledby="project-ai-describe-title">
              <h2 id="project-ai-describe-title">A. Décrire votre besoin</h2>
              <p>
                Aucun paramétrage technique n’est nécessaire. Précisez le type de projet souhaité,
                ou laissez l’IA vous guider.
              </p>
              {!flowId && pendingFlows.length > 0 ? (
                <div className="project-ai-field">
                  <strong>Reprendre un projet en préparation</strong>
                  {pendingFlows.map((flow) => (
                    <Link
                      key={flow.flowId}
                      className="btn ghost"
                      href={`/projets/nouveau?parcours=${flow.flowId}${mode}`}
                    >
                      {flow.title}
                    </Link>
                  ))}
                </div>
              ) : null}
              <form className="project-ai-field" onSubmit={startFlow}>
                <label htmlFor="project-ai-request">Décrivez votre projet</label>
                <textarea
                  id="project-ai-request"
                  rows={6}
                  maxLength={4000}
                  value={request}
                  readOnly={flowId !== null || loading}
                  onChange={(event) => setRequest(event.target.value)}
                  placeholder="Ex. Je vends des produits et je veux gérer les commandes de mes clients inscrits."
                  required
                />
                <small>
                  Exemples : boutique avec catalogue et commandes, assistant pour répondre aux
                  clients, suivi d’activité, ou site avec widget assistant.
                </small>
                <fieldset
                  disabled={flowId !== null || loading}
                  className="project-ai-options"
                  style={{ border: 0, padding: 0, margin: 0 }}
                >
                  <legend>Orientation souhaitée (facultatif)</legend>
                  {(
                    [
                      ["assistant", "Assistant IA"],
                      ["website", "Site dynamique"],
                      ["business-monitoring", "Suivi d’activité"],
                    ] as [string, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className="project-ai-option"
                      aria-pressed={orientation === id}
                      onClick={() => setOrientation(orientation === id ? null : id)}
                    >
                      <span>
                        <strong>{label}</strong>
                        <small>
                          {orientation === id
                            ? "Sélectionné"
                            : "Cliquer pour guider la préparation"}
                        </small>
                      </span>
                    </button>
                  ))}
                </fieldset>
                <label>
                  <input
                    type="checkbox"
                    checked={useExistingResources}
                    disabled={flowId !== null || loading}
                    onChange={(event) => setUseExistingResources(event.target.checked)}
                  />{" "}
                  Proposer mes ressources existantes à l’IA
                </label>
                {useExistingResources ? (
                  <small>
                    L’IA peut consulter les noms des modèles et vues, les champs et les statuts. Les
                    fiches restent privées.
                  </small>
                ) : null}
                <div className="project-ai-actions">
                  <button type="submit" className="btn" disabled={loading}>
                    {flowId
                      ? "Reprendre la préparation"
                      : retryAnalysis
                        ? "Relancer l’analyse"
                        : "Continuer"}
                  </button>
                  {flowId ? (
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={loading}
                      onClick={resetToDescribe}
                    >
                      Réécrire mon besoin
                    </button>
                  ) : null}
                </div>
              </form>
            </section>
          ) : null}

          {revision?.reviewCapabilities && !state?.project ? (
            <section className="project-ai-card" aria-labelledby="project-ai-update-title">
              <h2 id="project-ai-update-title">Actualiser le projet « {revision.brief.name} »</h2>
              <p>Ce parcours utilise une ancienne liste de fonctionnalités.</p>
              <ul className="project-ai-list">
                {(revision.brief.requestedCapabilities?.includes("media") ||
                  framing?.criteria.requiredCapabilities.includes("media")) && (
                  <li>{VISUAL_NOTE}</li>
                )}
                {revision.brief.requestedCapabilities?.includes("webhooks") && (
                  <li>Les envois vers un service externe seront proposés en différé.</li>
                )}
                {revision.brief.requestedCapabilities?.includes("notifications") && (
                  <li>Les notifications automatiques seront proposées en différé.</li>
                )}
              </ul>
              <p>
                Vous pourrez vérifier les changements avant de confirmer. L’actualisation ne
                consomme aucun token. La préparation suivante utilise l’IA.
              </p>
              <div className="project-ai-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={loading}
                  onClick={async () => {
                    const next = await post(
                      "select",
                      { expectedRevision: revision.number, reviewCapabilities: true },
                      "Actualisation du projet…",
                    );
                    if (next) {
                      setSelectedRendering(null);
                      setViewStep("prepare");
                    }
                  }}
                >
                  Actualiser mon cadrage
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={loading}
                  onClick={resetToDescribe}
                >
                  Réécrire mon besoin
                </button>
              </div>
            </section>
          ) : null}
          {guided &&
            revision &&
            !revision.reviewCapabilities &&
            !pendingQuestion &&
            !state?.project &&
            state?.status !== "creating" && (
              <details className="project-ai-card">
                <summary>Préciser ou modifier mon besoin</summary>
                <p>
                  Votre proposition sera révisée et devra être confirmée à nouveau. Cette réponse
                  utilise l’IA.
                </p>
                <label className="project-ai-field">
                  Votre message
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={free}
                    onChange={(e) => setAnswers({ ...answers, [GUIDED_MESSAGE]: e.target.value })}
                  />
                </label>
                <button
                  className="btn"
                  type="button"
                  disabled={loading || !!edits || !free.trim()}
                  onClick={() => void sendAnswer(GUIDED_MESSAGE)}
                >
                  Envoyer la précision
                </button>
              </details>
            )}
          {activeStep === "prepare" && revision && framing && !revision.reviewCapabilities ? (
            <>
              <section className="project-ai-card" aria-labelledby="project-ai-brief-title">
                <h2 id="project-ai-brief-title">Votre besoin compris</h2>
                <p>
                  <strong>{revision.brief.name}</strong> — {revision.brief.objective}
                </p>
                <p>Public visé : {revision.brief.audience}</p>
                {framing.intentions.length > 0 ? (
                  <div>
                    <strong>Fonctionnalités prévues</strong>
                    <ul className="project-ai-list">
                      {framing.intentions.map((intention) => (
                        <li key={intention}>{intention}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {framing.assumptions.includes(VISUAL_NOTE) && <p>{VISUAL_NOTE}</p>}
                {framing.resourceIntents.length > 0 && (
                  <div>
                    <strong>Ressources prévues</strong>
                    <div>
                      {framing.resourceIntents.map((intent) => (
                        <span key={`${intent.kind}:${intent.ref}`} className="project-ai-chip">
                          {RESOURCE_KIND_LABEL[intent.kind] ?? intent.kind} : {intent.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <strong>Accès et sécurité</strong>
                  <ul className="project-ai-list">
                    {framing.decisions.map((decision) => (
                      <li key={JSON.stringify(decision)}>{decisionText(decision)}</li>
                    ))}
                    <li>
                      Surface : {framing.criteria.surface === "page" ? "Page" : "Widget"} ·
                      Identification : {framing.criteria.identificationMode}
                    </li>
                  </ul>
                </div>
                {framing.unsupportedPromises.length > 0 ? (
                  <div className="project-ai-alert">
                    <strong>
                      {partial
                        ? "Fonctionnalités non prises en charge dans cette version"
                        : "Fonctionnalités non réalisables"}
                    </strong>
                    <ul className="project-ai-list">
                      {framing.unsupportedPromises.map((entry) => (
                        <li key={entry.requested}>
                          <strong>{entry.requested}</strong> — {entry.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {revision.changes.length > 0 && state?.status !== "confirmed" ? (
                  <details>
                    <summary>Modifications proposées par rapport au cadrage précédent</summary>
                    <ul className="project-ai-list">
                      {revision.changes.slice(0, 20).map((change) => (
                        <li key={JSON.stringify(change)}>
                          {change.action === "added"
                            ? "Ajout"
                            : change.action === "removed"
                              ? "Retrait"
                              : "Mise à jour"}{" "}
                          : {change.kind}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>

              {framing.openQuestions.length > 0 ? (
                <section className="project-ai-card" aria-labelledby="project-ai-questions-title">
                  <h2 id="project-ai-questions-title">Préciser votre besoin</h2>
                  {(guided ? framing.openQuestions.slice(0, 1) : framing.openQuestions).map(
                    (question) => (
                      <div key={question.id} className="project-ai-field">
                        <p>
                          <strong>{question.question}</strong>
                          <br />
                          <small>{question.why}</small>
                        </p>
                        {question.options !== undefined && question.options.length > 0 ? (
                          <div className="project-ai-options">
                            {question.options.map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                className="project-ai-option"
                                disabled={loading}
                                onClick={() => void chooseOption(question.id, option.id)}
                              >
                                <span>
                                  <strong>{option.label}</strong>
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                        <label htmlFor={`project-ai-answer-${question.id}`}>
                          Votre réponse (français ou malagasy)
                        </label>
                        <textarea
                          id={`project-ai-answer-${question.id}`}
                          rows={3}
                          value={answers[question.id] ?? ""}
                          onChange={(event) =>
                            setAnswers((current) => ({
                              ...current,
                              [question.id]: event.target.value,
                            }))
                          }
                        />
                        <div className="project-ai-actions">
                          <button
                            type="button"
                            className="btn"
                            disabled={loading}
                            onClick={() => void sendAnswer(question.id)}
                          >
                            Envoyer ma réponse
                          </button>
                        </div>
                      </div>
                    ),
                  )}
                </section>
              ) : null}

              {guided && !pendingQuestion && framing.feasibility !== "unsupported" && (
                <section className="project-ai-card">
                  <h2>Quelle présentation préférez-vous ?</h2>
                  {renderings}
                  {presentation && <p>Choix enregistré · {presentation.name}</p>}
                  {presentation && presentation.fields.length > 0 && (
                    <details>
                      <summary>Personnaliser les textes (facultatif)</summary>
                      <p>Un changement de modèle remplace les textes propres à la présentation.</p>
                      {presentation.fields.map((f) => (
                        <label className="project-ai-field" key={f.key}>
                          {f.label}
                          <textarea
                            rows={f.multiline ? 3 : 1}
                            disabled={loading}
                            maxLength={f.limit}
                            value={(edits ?? presentation.values)[f.key] ?? ""}
                            placeholder="Laisser le moteur proposer le texte"
                            onChange={(e) => {
                              const next = { ...(edits ?? presentation.values) };
                              if (e.target.value) next[f.key] = e.target.value;
                              else delete next[f.key];
                              setEdits(next);
                            }}
                          />
                        </label>
                      ))}
                      {edits && (
                        <div className="project-ai-actions">
                          <button
                            type="button"
                            className="btn"
                            disabled={loading}
                            onClick={() =>
                              void post(
                                "select",
                                {
                                  expectedRevision: revision.number,
                                  presentation: presentation.rendering,
                                  values: edits,
                                },
                                "Enregistrement…",
                              )
                            }
                          >
                            Enregistrer les textes
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            disabled={loading}
                            onClick={() => setEdits(null)}
                          >
                            Annuler
                          </button>
                        </div>
                      )}
                    </details>
                  )}
                </section>
              )}
              {readiness !== null && readinessGaps.length > 0 ? (
                <section
                  className="project-ai-card project-ai-readiness"
                  aria-labelledby="project-ai-readiness-title"
                  data-readiness-status={readinessStatus ?? "needs_information"}
                >
                  <h2 id="project-ai-readiness-title">
                    {readinessStatus === "contradiction" ? "À corriger" : "À compléter"}
                  </h2>
                  {readinessGaps
                    .filter(
                      (gap, index, all) =>
                        all.findIndex(
                          (candidate) =>
                            candidate.code === gap.code && candidate.parameter === gap.parameter,
                        ) === index,
                    )
                    .map((gap) => {
                      const byCode = decisionGuidanceFor(gap.code);
                      const guidance =
                        byCode.code === "generic"
                          ? decisionGuidanceFor(gap.legacyErrorCodes[0] ?? "")
                          : byCode;
                      return (
                        <div
                          key={`${gap.code}:${gap.parameter ?? ""}`}
                          className="project-ai-field"
                        >
                          <strong>{guidance.title}</strong>
                          <p>{guidance.message}</p>
                          <div className="project-ai-actions">
                            {guidance.actions.map((action) => (
                              <button
                                key={action.code}
                                type="button"
                                className="btn ghost"
                                disabled={loading}
                                onClick={() => applyGuidanceAction(action, gap.parameter)}
                              >
                                {action.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                </section>
              ) : null}
              {framing.feasibility === "unsupported" ? (
                <button type="button" className="btn" onClick={resetToDescribe}>
                  Réécrire mon besoin
                </button>
              ) : framing.openQuestions.length === 0 && revision.status === "proposed" ? (
                <section className="project-ai-card" aria-labelledby="project-ai-confirm-title">
                  <h2 id="project-ai-confirm-title">
                    {readinessStatus === "ready_to_confirm"
                      ? "Prêt à vérifier"
                      : "Confirmer le cadrage"}
                  </h2>
                  {framing.transferModelRef && (
                    <p>
                      Après validation de «{" "}
                      {framing.resourceIntents.find((i) => i.ref === framing.transferModelRef)
                        ?.label ?? framing.transferModelRef}{" "}
                      », une transmission vers votre service sera préparée. Vous choisirez les
                      champs et la destination. Elle restera désactivée.
                    </p>
                  )}
                  <p>
                    Les questions sont traitées. Confirmez le cadrage pour passer à la préparation
                    du projet. Toute modification ultérieure exigera une nouvelle confirmation.
                  </p>
                  {partial ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={acceptedDeferred}
                        onChange={(event) => setAcceptedDeferred(event.target.checked)}
                      />{" "}
                      J’accepte explicitement que les fonctionnalités différées ci-dessus ne soient
                      pas incluses dans cette version.
                    </label>
                  ) : null}
                  <div className="project-ai-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={loading || !canConfirm || !!edits || !!free.trim()}
                      onClick={() => void confirmRevision()}
                    >
                      Confirmer le cadrage
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={loading}
                      onClick={resetToDescribe}
                    >
                      Réécrire mon besoin
                    </button>
                  </div>
                </section>
              ) : null}
            </>
          ) : null}

          {activeStep === "create" && revision && framing && !revision.reviewCapabilities ? (
            <>
              {state?.status === "creating" ? (
                <section className="project-ai-card">
                  <p>La création précédente doit être vérifiée avant toute nouvelle tentative.</p>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={loading}
                    onClick={() => void loadFlow(state.flowId)}
                  >
                    Actualiser
                  </button>
                </section>
              ) : null}
              {!state?.project && state?.status !== "creating" ? (
                <section className="project-ai-card" aria-labelledby="project-ai-rendering-title">
                  <h2 id="project-ai-rendering-title" tabIndex={-1}>
                    {guided && presentation
                      ? "Présentation du projet"
                      : "Choisir le rendu du projet"}
                  </h2>
                  {guided &&
                  presentation &&
                  sameRendering(selectedRendering, presentation.rendering) ? (
                    <details>
                      <summary>{presentation.name} · Voir les autres présentations</summary>
                      {renderings}
                      <p>
                        Les textes personnalisés ne s’appliquent qu’au modèle choisi lors du
                        cadrage.
                      </p>
                    </details>
                  ) : (
                    renderings
                  )}
                  {matchesComposition &&
                    state?.composition?.ready &&
                    !state.plan &&
                    !pendingTransfer && (
                      <button
                        className="btn"
                        type="button"
                        disabled={loading || !canPrepare}
                        onClick={() =>
                          state.composition?.rendering === "template"
                            ? void composeAndPrepare(undefined, true)
                            : void post("resolve", { choices: [] }, "Vérification des dépendances…")
                        }
                      >
                        Revérifier le plan sans appel IA
                      </button>
                    )}
                  {preservePresentation && (
                    <p>
                      Vos fiches, leurs destinations et les accès restent inchangés. Le nouveau
                      modèle utilisera ses propres paramètres. Si les liaisons ne conviennent pas,
                      votre préparation actuelle sera conservée.
                    </p>
                  )}
                  {!matchesComposition || state?.composition?.retryDraft ? (
                    <div className="project-ai-actions">
                      <button
                        type="button"
                        className="btn"
                        disabled={loading || selectedRendering === null || !canPrepare}
                        onClick={() => void composeAndPrepare()}
                      >
                        {matchesComposition
                          ? "Réessayer la préparation (appel IA payant)"
                          : preservePresentation
                            ? "Vérifier cette présentation sans appel IA"
                            : "Préparer mon projet"}
                      </button>
                      {!canPrepare ? <span>Confirmez d’abord le cadrage à l’étape B.</span> : null}
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={loading}
                        onClick={resetToDescribe}
                      >
                        Réécrire mon besoin
                      </button>
                    </div>
                  ) : null}
                  {matchesComposition && state?.composition?.blockers.length ? (
                    <div className="project-ai-alert" role="alert">
                      {state.composition.collectionOptions?.length ? (
                        <fieldset disabled={loading}>
                          <legend>Quelle fiche doit recevoir les demandes ?</legend>
                          <p>
                            Conservez ce rendu et le cadrage. Seule la fiche choisie recevra les
                            demandes. Les autres modèles restent dans votre projet. Aucun nouvel
                            appel IA.
                          </p>
                          <div className="project-ai-actions">
                            {state.composition.collectionOptions.map((option) => (
                              <button
                                type="button"
                                className="btn"
                                key={option.key}
                                onClick={() => void composeAndPrepare(option.key)}
                              >
                                Utiliser « {option.label} »
                              </button>
                            ))}
                          </div>
                        </fieldset>
                      ) : (
                        <>
                          <strong>Votre préparation est conservée.</strong>
                          <ul className="project-ai-list">
                            {state.composition.blockers.map((blocker) => (
                              <li key={blocker}>{blocker}</li>
                            ))}
                          </ul>
                        </>
                      )}
                      <div className="project-ai-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={loading}
                          onClick={() => {
                            setSelectedRendering(null);
                            setConfirmedToken(null);
                            document.getElementById("project-ai-rendering-title")?.focus();
                          }}
                        >
                          Changer de modèle visuel
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={loading}
                          onClick={resetToDescribe}
                        >
                          Réécrire mon besoin
                        </button>
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {monitoring &&
                matchesComposition &&
                !state?.project &&
                state?.status !== "creating" && (
                  <MonitoringEditor
                    key={state?.stateToken}
                    state={monitoring}
                    disabled={loading}
                    save={(edit) => void adjust(edit)}
                  />
                )}
              {state?.composition?.ready &&
              !pendingTransfer &&
              matchesComposition &&
              !state.project &&
              state.status !== "creating" ? (
                <section className="project-ai-card" aria-labelledby="project-ai-summary-title">
                  <h2 id="project-ai-summary-title">Vérifier le projet préparé</h2>
                  {(state.composition.resources.models.length > 0 ||
                    state.composition.resources.reusedModels.length > 0 ||
                    state.composition.resources.views.length > 0) && (
                    <div>
                      <strong>Ressources prévues</strong>
                      <div>
                        {state.composition.resources.models.map((model) => (
                          <span key={model} className="project-ai-chip">
                            Modèle : {model}
                          </span>
                        ))}
                        {state.composition.resources.reusedModels.map((model) => (
                          <span key={`reuse-${model}`} className="project-ai-chip">
                            Réutilisé : {model}
                          </span>
                        ))}
                        {state.composition.resources.views.map((view) => (
                          <span key={view} className="project-ai-chip">
                            Vue : {view}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {state.composition.resources.displays?.length ? (
                    <div>
                      <strong>Données affichées</strong>
                      {Array.from(new Set(state.composition.resources.displays)).map((s) => (
                        <p key={s}>{s}</p>
                      ))}
                    </div>
                  ) : null}
                  {state.composition.resources.receives?.length ? (
                    <div>
                      <strong>Fiches qui recevront les demandes</strong>
                      <p>{state.composition.resources.receives.join(", ")}</p>
                    </div>
                  ) : null}
                  {state.plan?.status === "choices_required" ? (
                    <div>
                      <strong>Choix restants</strong>
                      {state.plan.choices.map((choice) => (
                        <fieldset
                          key={choice.key}
                          style={{ border: 0, padding: 0, margin: "0 0 .75rem" }}
                        >
                          <legend>{choice.subject}</legend>
                          <div className="project-ai-actions">
                            {choice.options.map((option) => {
                              const selected =
                                (choiceActions[choice.key] ?? choice.options[0]?.action) ===
                                option.action;
                              return (
                                <button
                                  key={option.action}
                                  type="button"
                                  className="btn"
                                  aria-pressed={selected}
                                  onClick={() =>
                                    setChoiceActions((current) => ({
                                      ...current,
                                      [choice.key]: option.action,
                                    }))
                                  }
                                >
                                  {option.label}
                                </button>
                              );
                            })}
                          </div>
                        </fieldset>
                      ))}
                      <button
                        type="button"
                        className="btn"
                        disabled={loading}
                        onClick={() => void submitChoices()}
                      >
                        Valider ces choix
                      </button>
                    </div>
                  ) : state.plan?.status === "plan_ready" ? (
                    <div>
                      <strong>Récapitulatif final</strong>
                      {monitoring?.transfer && (
                        <label className="project-ai-field">
                          Destination HTTPS du webhook désactivé
                          <input
                            key={state.stateToken}
                            type="url"
                            ref={destination}
                            required
                            maxLength={1500}
                            autoComplete="off"
                            placeholder="https://service.exemple.mg/inscriptions"
                            onChange={() => setConfirmedToken(null)}
                          />
                          <small>
                            Adresse publique sans clé, identifiant ni paramètres. Aucun envoi
                            pendant la création.
                          </small>
                        </label>
                      )}
                      <ul className="project-ai-list">
                        {state.plan.summary.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                      <label>
                        <input
                          type="checkbox"
                          checked={confirmedPlan}
                          onChange={(event) =>
                            setConfirmedToken(event.target.checked ? state.stateToken : null)
                          }
                        />{" "}
                        Je confirme que ce récapitulatif correspond à mon projet. Le projet sera
                        créé inactif ; son activation restera explicite.
                      </label>
                      <div className="project-ai-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={loading || !confirmedPlan}
                          onClick={() => void commit()}
                        >
                          Confirmer et créer le projet
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={loading}
                          onClick={() => void loadFlow(state.flowId)}
                        >
                          Actualiser
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="project-ai-actions">
                      <button
                        type="button"
                        className="btn"
                        disabled={loading}
                        onClick={() =>
                          void post("resolve", { choices: [] }, "Vérification des dépendances…")
                        }
                      >
                        Vérifier les dépendances
                      </button>
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={loading}
                        onClick={resetToDescribe}
                      >
                        Réécrire mon besoin
                      </button>
                    </div>
                  )}
                </section>
              ) : null}

              {state?.project ? (
                <section
                  className="project-ai-card project-ai-success"
                  aria-labelledby="project-ai-done-title"
                >
                  <h2 id="project-ai-done-title">Votre projet est créé</h2>
                  <p>
                    Le projet a été créé inactif. Vous pouvez maintenant le configurer, le tester ou
                    l’activer depuis les pages existantes.
                  </p>
                  <div className="project-ai-actions">
                    <Link className="btn" href={state.project.previewPath}>
                      Tester le projet
                    </Link>
                    <Link className="btn" href={state.project.configurationPath}>
                      Configurer le projet
                    </Link>
                    <Link className="btn ghost" href={state.project.activationPath}>
                      Gérer l’activation
                    </Link>
                  </div>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
