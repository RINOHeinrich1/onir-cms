import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { type Actor, actorCan, organizationOf } from "@/application/actor";
import { ConflictError, ForbiddenError, ValidationError } from "@/application/errors";
import type {
  CommitFactRevalidationInput,
  ProjectCreationFlow,
  ProjectCreationFlowStore,
  ProjectCreationRendering,
  ProjectCreationStatus,
} from "@/application/ports/project-creation-flow-store";
import type { ProjectSpecGenerationStoreKey } from "@/application/ports/project-spec-generation-store";
import type { Session } from "@/application/ports/session-repository";
import {
  frameProjectBrief,
  type ProjectFramingDependencies,
} from "@/application/use-cases/project-bundle/frame-project-brief";
import {
  type GenerateProjectSpecInput,
  generateProjectSpec,
  type ProjectSpecGenerationDependencies,
} from "@/application/use-cases/project-bundle/generate-project-spec";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import type {
  AnswerProjectCreationQuestionInput,
  ConfirmProjectCreationRevisionInput,
} from "@/application/use-cases/project-bundle/project-creation-revisions";
import {
  answerProjectCreationQuestion,
  confirmProjectCreationRevision,
  recommendProjectTemplates,
  reviewPreviousCapabilities,
  saveGuidedPresentation,
  selectProjectCreationOption,
} from "@/application/use-cases/project-bundle/project-creation-revisions";
import {
  inspectProjectFinalPlan,
  resolveProjectFinalPlan,
} from "@/application/use-cases/project-bundle/resolve-final-plan";
import {
  pageTemplateRecommendations,
  type TemplateOptionsPageInfo,
  type TemplateVersionsMode,
} from "@/application/use-cases/project-creation/template-pagination";
import type {
  ProjectFramingResult,
  ProjectTemplateRecommendation,
} from "@/domain/project-bundle/brief-framing";
import { collectionOptions } from "@/domain/project-bundle/collection-recovery";
import { needsCapabilityReview } from "@/domain/project-bundle/creation-capabilities";
import { renderingMessage, renderingPolicy } from "@/domain/project-bundle/creation-rendering";
import {
  type CreationReadiness,
  computeCreationReadiness,
} from "@/domain/project-bundle/creation-requirements";
import {
  deferredFeaturesAccepted,
  type ProjectCreationRevision,
} from "@/domain/project-bundle/creation-revision";
import type { ProjectDecisionChoice } from "@/domain/project-bundle/decision-draft";
import type { ProjectPlanReceipt, ProjectResolutionPlan } from "@/domain/project-bundle/final-plan";
import {
  DESTINATION_SLOT,
  type MonitoringSummary,
  monitoringSummary,
} from "@/domain/project-bundle/project-monitoring";
import { coverageGapCategory } from "@/domain/project-bundle/spec-coverage";
import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";
import type { ProgressObserver } from "@/domain/project-creation-progress";
import { hostnameBlocked, isPrivateWebhookAddress } from "@/lib/webhook-ssrf";
import { creationReview, hasInertSources, reviewedChoices } from "./creation-review";
import { reviewGuidance } from "./review-guidance";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const IDEMPOTENCY = /^[A-Za-z0-9_.:-]{8,160}$/;
function creationMaxAttempts(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 8)
    throw new ValidationError("Nombre de tentatives IA invalide (1 à 8)");
  return value;
}

export type ProjectCreationCommitPort = (input: {
  actor: Actor;
  session: Session;
  rawInput: unknown;
  options: {
    route: "ai_creation";
    facts: CommitFactRevalidationInput;
  };
}) => Promise<{
  projectId: string;
  planHash: string;
  warnings: readonly string[];
  replayed: boolean;
}>;

export type ProjectCreationOrchestratorDependencies = Readonly<{
  observe?: ProgressObserver;
  executionId?: string;
  flows: ProjectCreationFlowStore;
  framing: ProjectFramingDependencies;
  generation: ProjectSpecGenerationDependencies;
  preview: ProjectPreviewDependencies;
  signPlanReceipt: (
    actor: Actor,
    authSessionId: string,
    planHash: string,
  ) => Promise<ProjectPlanReceipt>;
  commit: ProjectCreationCommitPort;
}>;

const TEMPLATE_STATE_LABEL: Record<ProjectTemplateRecommendation["bucket"], string> = {
  installed_compatible: "Installé et compatible",
  available_install_required: "Disponible — installation autorisée",
  requires_permission: "Disponible — permission d'installation requise",
  known_without_package: "Connu mais package absent",
  incompatible_or_unavailable: "Incompatible ou indisponible",
};

const ACTION_LABEL: Record<string, string> = {
  create_project_inactive: "Créer le projet (inactif)",
  preserve_access_policy: "Conserver la politique d'accès",
  reuse_template: "Utiliser le modèle sélectionné",
  install_template: "Installer et utiliser le modèle",
  create_model: "Créer le modèle",
  reuse_model: "Réutiliser le modèle existant",
  create_model_version: "Créer la version du modèle",
  reuse_model_version: "Réutiliser la version existante",
  create_privacy_policy: "Créer la politique de confidentialité",
  reuse_privacy_policy: "Réutiliser la politique de confidentialité",
  assign_profile: "Associer le modèle de profil",
  create_record: "Créer les données de démonstration",
  preserve_source_disabled: "Conserver la source désactivée",
  preserve_empty_selection: "Conserver la sélection vide",
  expose_declared_source: "Exposer la source autorisée",
  preserve_legacy_sources: "Conserver les réglages de compatibilité existants",
  create_view: "Créer la vue métier",
  create_attachment: "Attacher la vue",
  preserve_attachment_disabled: "Conserver l'attachement désactivé",
  publish_binding: "Publier le binding",
  mask_default_binding: "Masquer le binding par défaut",
  leave_binding_unbound: "Laisser le binding non lié",
  reuse_template_package: "Réutiliser le package vérifié",
  create_webhook_disabled: "Créer le webhook désactivé",
  inherit_response_route: "Réponses IA selon les réglages de votre organisation",
  assign_preferred_model: "Utiliser le modèle IA choisi",
  materialize_configuration: "Appliquer la configuration",
  import_verified_asset: "Importer les fichiers vérifiés",
  defer_secret_value: "Renseigner la destination HTTPS à la confirmation",
  recheck_project_capacity: "Revérifier la capacité projet",
  recheck_storage_capacity: "Revérifier le stockage",
};

const CAPABILITY_LABEL: Record<string, string> = {
  assistant: "Assistant IA",
  public_chat: "Chat public",
  website: "Site web",
  lead_capture: "Capture de prospects",
  data_collection: "Collecte de données",
  business_models: "Modèles métier",
  business_views: "Vues métier",
  activity_monitoring: "Suivi d'activité",
  knowledge: "Connaissances",
  registered_users: "Utilisateurs inscrits",
  media: "Médias",
  webhooks: "Webhooks",
  notifications: "Notifications",
};

function publicTemplateOption(rec: ProjectTemplateRecommendation) {
  return {
    publisherId: rec.identity.publisherId,
    key: rec.identity.key,
    version: rec.identity.version,
    name: rec.name,
    description: rec.description,
    state: TEMPLATE_STATE_LABEL[rec.bucket],
    bucket: rec.bucket,
    selectable:
      rec.bucket === "installed_compatible" ||
      (rec.bucket === "available_install_required" && rec.installationAllowed),
    installationRequired: rec.installationRequired,
    selectableHint:
      rec.bucket === "requires_permission"
        ? "Demandez la permission d'installation à un administrateur."
        : rec.bucket === "known_without_package"
          ? "Le package de ce modèle n'est pas disponible."
          : rec.bucket === "incompatible_or_unavailable"
            ? (rec.diagnostics.map(renderingMessage).find(Boolean) ??
              "Ce modèle n'est pas compatible avec le besoin confirmé.")
            : null,
  };
}

function nativeRendering(revision: ProjectCreationRevision, chatViewsEnabled = false) {
  const { issues } = renderingPolicy(revision, null, chatViewsEnabled);
  const reason =
    revision.framing.feasibility === "unsupported" ||
    !deferredFeaturesAccepted(revision) ||
    needsCapabilityReview(revision)
      ? "Le cadrage doit d’abord être finalisé."
      : issues.length
        ? (renderingMessage(issues[0] ?? "") ?? "Un modèle visuel est nécessaire.")
        : null;
  return { available: reason === null, reason };
}

function blockersFromGeneration(result: ProjectSpecGenerationResult): string[] {
  const messages: string[] = [];
  for (const gap of result.coverage.blocking) {
    if (gap.code === "capability_not_covered") {
      const capability = gap.path.split("/").pop() ?? "";
      const reason =
        (result.coverage.capabilities ?? []).find((entry) => entry.capability === capability)
          ?.reason ?? null;
      if (reason === "template_form_missing")
        messages.push(
          "Le modèle visuel ne fournit pas de formulaire. Choisissez un modèle avec formulaire ou vérifiez si la collecte par conversation est disponible.",
        );
      else if (reason === "collection_model_missing")
        messages.push("Il manque la fiche qui recevra les demandes.");
      else if (reason === "collection_mission_not_requested")
        messages.push(
          "Le projet est configuré uniquement pour informer. Relancez la préparation pour activer la collecte prévue.",
        );
      else if (reason === "collection_chat_mode_missing")
        messages.push("La collecte par conversation doit être activée pour ce rendu.");
      else if (reason === "collection_target_required")
        messages.push("Choisissez la fiche qui recevra les demandes.");
      else if (reason === "capability_role_ambiguous")
        messages.push(
          "Plusieurs modèles peuvent porter la collecte : précisez lequel doit recevoir les demandes.",
        );
      else if (reason === "bound_business_view_missing")
        messages.push("La vue doit être reliée à un affichage ou à une conversation autorisée.");
      else
        messages.push(
          `Fonctionnalité non prise en charge par le socle actuel : ${
            CAPABILITY_LABEL[capability] ?? capability
          }.`,
        );
    } else if (gap.code === "transfer_target_missing") {
      messages.push(
        "La fiche partagée qui doit transmettre les demandes manque ou ne propose aucun champ compatible.",
      );
    } else if (gap.code === "indicator_invalid") {
      messages.push(
        "Le calcul ou son affichage a été refusé par le validateur des vues métier. Précisez les données ou le calcul attendu.",
      );
    } else if (gap.code === "binding_fiche_mapping_invalid") {
      messages.push(
        "La liaison entre les champs de la fiche et la présentation doit être corrigée.",
      );
    } else if (gap.code === "binding_fiche_unavailable") {
      messages.push("La fiche liée est indisponible ou son accès est interdit sur cette page.");
    } else if (renderingMessage(gap.code)) {
      messages.push(renderingMessage(gap.code) ?? "");
    } else if (gap.code === "primary_channel_disabled") {
      messages.push("Le canal principal demandé est désactivé.");
    } else if (gap.code === "chat_view_unavailable") {
      messages.push("La consultation de cette vue par conversation est indisponible.");
    } else if (gap.code === "mandatory_contract_unbound") {
      const contract = gap.path.split("/").pop() ?? "";
      messages.push(
        `La liaison de données obligatoire « ${contract} » doit être complétée dans le rendu (galerie, catalogue ou formulaire concerné).`,
      );
    } else if (gap.code === "capability_role_ambiguous") {
      messages.push("Plusieurs modèles ont un rôle ambigu : une clarification est nécessaire.");
    } else if (gap.code === "resource_intent_not_covered") {
      messages.push(
        `La ressource « ${gap.path.split("/").pop() ?? ""} » n'est pas représentée dans le projet.`,
      );
    } else if (gap.code === "widget_template_required") {
      messages.push(
        "Un widget nécessite un modèle visuel : choisissez un template ou désactivez le widget.",
      );
    } else if (gap.code === "native_rendering_contracts_unsupported") {
      messages.push("Le rendu natif ne peut pas satisfaire un contrat de données de template.");
    } else if (gap.code === "model_not_confirmed" || gap.code === "business_view_not_confirmed") {
      messages.push("Une ressource générée ne figure pas dans les ressources confirmées.");
    } else if (
      gap.code === "decision_ownership_contradiction" ||
      gap.code === "decision_model_target_missing" ||
      gap.code === "decision_profile_contradiction" ||
      gap.code === "decision_identification_contradiction"
    ) {
      messages.push("Une décision confirmée n'est pas respectée exactement dans le projet généré.");
    } else {
      messages.push(
        "Un point bloquant empêche la préparation du projet (voir l'étape précédente).",
      );
    }
  }
  return [...new Set(messages)];
}

function planSummary(
  plan: ProjectResolutionPlan,
  templateName: string | null,
  inertSources: boolean,
): string[] {
  if (!("operations" in plan)) return [];
  const operations = plan.operations.flatMap((operation) => {
    if (operation.action === "preserve_legacy_sources" && inertSources) return [];
    if (operation.action === "reuse_template" && templateName)
      return [`Modèle visuel · ${templateName}`];
    if (operation.action === "install_template" && templateName)
      return [`Installer le modèle visuel · ${templateName}`];
    const action = ACTION_LABEL[operation.action] ?? "Appliquer l'opération prévue";
    const subject = operation.subject;
    const detail =
      "ref" in subject && typeof subject.ref === "string" && subject.ref.length > 0
        ? ` « ${subject.ref} »`
        : "";
    return `${action}${detail}`;
  });
  const accessLabels: Record<string, string> = {
    anonymous: "accès anonyme",
    contact: "identification par contact",
    otp: "code temporaire",
    internal: "accès interne",
    registered: "compte utilisateur",
  };
  const channels = (["page", "widget"] as const).map((surface) => {
    const channel = plan.channels[surface];
    const label = surface === "page" ? "Page" : "Widget";
    return `${label} : ${channel.enabled ? (accessLabels[channel.identificationMode] ?? channel.identificationMode) : "désactivé"}`;
  });
  return [
    ...channels,
    ...(Object.values(plan.channels).some(
      (channel) => channel.enabled && channel.identificationMode === "registered",
    )
      ? [
          `Approbation des inscriptions : ${plan.registration.approvalRequired ? "requise" : "non requise"}`,
          `Double authentification : ${plan.registration.twoFactorRequired ? "requise" : "non requise"}`,
        ]
      : []),
    ...operations,
  ];
}

function publicChoices(result: Awaited<ReturnType<typeof resolveProjectFinalPlan>>) {
  if (!result.ok) return [];
  const choices: {
    key: string;
    subject: string;
    options: { action: string; label: string }[];
  }[] = [];
  for (const decision of result.draft.decisions) {
    if (decision.state !== "choice_required") continue;
    const subject =
      decision.subject.kind === "webhook"
        ? "Transmission après validation de la fiche"
        : decision.subject.kind === "response_ai"
          ? "IA pour les réponses"
          : decision.subject.kind === "legacy_sources"
            ? "Réglages de compatibilité à vérifier"
            : decision.subject.kind === "template"
              ? "Modèle visuel"
              : "ref" in decision.subject && typeof decision.subject.ref === "string"
                ? `${decision.subject.kind} « ${decision.subject.ref} »`
                : decision.subject.kind;
    choices.push({
      key: decision.key,
      subject,
      options: decision.allowedActions.map((action) => ({
        action,
        label: ACTION_LABEL[action] ?? "Appliquer le choix recommandé",
      })),
    });
  }
  return choices;
}

function statusForRevision(revision: ProjectCreationRevision): ProjectCreationStatus {
  if (revision.status === "confirmed") return "confirmed";
  return revision.framing.openQuestions.length > 0 ? "needs_clarification" : "revision_ready";
}
function statusForFramingResult(
  result: Pick<ProjectFramingResult, "revision" | "framing">,
): ProjectCreationStatus {
  if (result.revision.status === "confirmed") return "confirmed";
  return result.framing.openQuestions.length > 0 ? "needs_clarification" : "revision_ready";
}

export type ProjectCreationPublicState = Readonly<{
  reviewChanged?: boolean;
  flowId: string;
  stateToken: string;
  status: ProjectCreationStatus;
  request: string;
  useExistingResources: boolean;
  readiness: CreationReadiness | null;
  revision: Readonly<{
    id: string;
    number: number;
    status: "proposed" | "confirmed" | "superseded";
    brief: ProjectCreationRevision["brief"];
    framing: ProjectCreationRevision["framing"];
    guided?: ProjectCreationRevision["provenance"]["guided"];
    changes: ProjectCreationRevision["provenance"]["changes"] extends undefined
      ? []
      : NonNullable<ProjectCreationRevision["provenance"]["changes"]>;
    acceptedDeferred: ProjectCreationRevision["deferredAccepted"];
    templateOptions: readonly ReturnType<typeof publicTemplateOption>[];
    templateOptionsPage: TemplateOptionsPageInfo;
    reviewCapabilities: boolean;
    nativeRendering: ReturnType<typeof nativeRendering>;
  }> | null;
  composition: Readonly<{
    ready: boolean;
    rendering: "template" | "native" | null;
    template: Readonly<{ publisherId: string; key: string; version: string }> | null;
    blockers: readonly string[];
    monitoring?: MonitoringSummary;
    collectionOptions: readonly { key: string; label: string }[];
    retryDraft: boolean;
    resources: Readonly<{
      models: readonly string[];
      views: readonly string[];
      reusedModels: readonly string[];
      displays?: readonly string[];
      receives?: readonly string[];
    }>;
  }> | null;
  plan: Readonly<{
    status: "choices_required" | "plan_ready";
    choices: readonly {
      key: string;
      subject: string;
      options: { action: string; label: string }[];
    }[];
    summary: readonly string[];
  }> | null;
  project: Readonly<{
    id: string;
    previewPath: string;
    configurationPath: string;
    activationPath: string;
  }> | null;
}>;

function generationKey(
  organizationId: string,
  actorId: string,
  sessionId: string,
  generationHash: string,
): ProjectSpecGenerationStoreKey {
  return { organizationId, actorId, sessionId, generationHash };
}

export async function createProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  authSession: Session,
  rawInput: unknown,
  headerIdempotencyKey?: string | null,
): Promise<ProjectCreationPublicState> {
  const organizationId = organizationOf(actor);
  if (
    rawInput === null ||
    typeof rawInput !== "object" ||
    Array.isArray(rawInput) ||
    Object.keys(rawInput as Record<string, unknown>).some(
      (key) => !["request", "orientation", "useExistingResources", "maxAttempts"].includes(key),
    )
  )
    throw new ValidationError("Demande de création invalide");
  const reuse = (rawInput as { useExistingResources?: unknown }).useExistingResources;
  if (reuse !== undefined && typeof reuse !== "boolean")
    throw new ValidationError("Choix de réutilisation invalide");
  const useExistingResources = reuse === true;
  const initialMaxAttempts = creationMaxAttempts(
    (rawInput as { maxAttempts?: unknown }).maxAttempts,
  );
  const rawRequest = (rawInput as { request?: unknown }).request;
  if (typeof rawRequest !== "string") throw new ValidationError("Demande de création invalide");
  const request = rawRequest.trim();
  if (request.length < 5 || request.length > 4000)
    throw new ValidationError("Décrivez votre besoin en quelques phrases (5 à 4000 caractères).");
  const orientationRaw = (rawInput as { orientation?: unknown }).orientation;
  const orientation =
    orientationRaw === undefined || orientationRaw === null
      ? null
      : ["assistant", "website", "business-monitoring"].includes(String(orientationRaw))
        ? String(orientationRaw)
        : null;
  if (orientationRaw !== undefined && orientationRaw !== null && orientation === null)
    throw new ValidationError("Orientation de projet invalide");
  const canonicalRequest =
    orientation === null ? request : `${request}\nOrientation souhaitée : ${orientation}`;
  const idempotencyKey =
    headerIdempotencyKey !== undefined &&
    headerIdempotencyKey !== null &&
    headerIdempotencyKey !== ""
      ? headerIdempotencyKey
      : createHash("sha256")
          .update(
            JSON.stringify([
              organizationId,
              actor.id,
              canonicalRequest,
              ...(useExistingResources ? [true] : []),
            ]),
          )
          .digest("hex");
  if (!IDEMPOTENCY.test(idempotencyKey))
    throw new ValidationError("Clé d'idempotence de parcours invalide");
  const created = await deps.flows.createIdempotent({
    id: randomUUID(),
    organizationId,
    actorId: actor.id,
    authSessionId: authSession.id,
    request: canonicalRequest,
    useExistingResources,
    idempotencyKey,
    commitIdempotencyKey: randomUUID(),
  });
  deps.observe?.("flow", { tone: "ok" });
  return resumeFraming(deps, actor, authSession.id, created.flow, 0, false, initialMaxAttempts);
}

async function resumeFraming(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  authSessionId: string,
  initial: ProjectCreationFlow,
  repairRound = 0,
  manualRetry = false,
  resumeMaxAttempts?: number,
): Promise<ProjectCreationPublicState> {
  const organizationId = organizationOf(actor);
  let flow = initial;
  if (flow.projectId !== null) {
    deps.observe?.("replay", { tone: "ok" });
    return publicState(deps, actor, flow);
  }
  const current = await deps.framing.revisions.getCurrent(organizationId, actor.id, flow.id);
  if (current === null && (flow.status === "described" || flow.status === "failed")) {
    const framed = await frameProjectBrief(deps.framing, actor, {
      sessionId: flow.id,
      request: flow.request,
      initialFlow: true,
      useExistingResources: flow.useExistingResources,
      target: null,
      ...(repairRound > 0 ? { repairRound } : {}),
      ...(manualRetry ? { manualRetry: true } : {}),
      ...(resumeMaxAttempts === undefined ? {} : { maxAttempts: resumeMaxAttempts }),
    });
    flow = await deps.flows.update(organizationId, actor.id, flow.id, flow.stateToken, {
      revisionId: framed.revision.id,
      revisionNumber: framed.revision.revisionNumber,
      revisionDigest: framed.revision.canonicalDigest,
      status: framed.framing.openQuestions.length > 0 ? "needs_clarification" : "revision_ready",
      errorCode: null,
    });
  } else if (current !== null) {
    return getProjectCreation(deps, actor, flow.id, authSessionId);
  }
  return publicState(deps, actor, flow);
}

async function loadFlow(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
): Promise<ProjectCreationFlow> {
  const organizationId = organizationOf(actor);
  if (!UUID.test(flowId)) throw new ValidationError("Parcours de création invalide");
  const flow = await deps.flows.get(organizationId, actor.id, flowId);
  if (flow === null) throw new ForbiddenError();
  return flow;
}

/** The token identifies the rendered server state, not authority to change it. */
function transitionInput(flow: ProjectCreationFlow, rawInput: unknown): Record<string, unknown> {
  if (rawInput === null || typeof rawInput !== "object" || Array.isArray(rawInput))
    throw new ValidationError("Transition de parcours invalide");
  const { expectedState, ...input } = rawInput as Record<string, unknown>;
  if (typeof expectedState !== "string" || !UUID.test(expectedState))
    throw new ValidationError("Version de parcours requise");
  if (flow.stateToken !== expectedState)
    throw new ConflictError("Parcours modifié. Rechargez avant de continuer.");
  if (flow.status === "creating" || flow.status === "created" || flow.projectId !== null)
    throw new ConflictError("Ce parcours ne peut plus être modifié");
  return input;
}

export async function listProjectCreations(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
) {
  const flows = await deps.flows.listPending(organizationOf(actor), actor.id);
  return flows.map((flow) => ({
    flowId: flow.id,
    title: flow.request.slice(0, 120),
    updatedAt: flow.updatedAt,
  }));
}

export async function resumeProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  authSessionId: string,
  flowId: string,
  rawInput: unknown,
): Promise<ProjectCreationPublicState> {
  const flow = await loadFlow(deps, actor, flowId);
  const input = transitionInput(flow, rawInput);
  if (
    Object.keys(input).some(
      (key) => key !== "repairRound" && key !== "manualRetry" && key !== "maxAttempts",
    )
  )
    throw new ValidationError("Reprise de parcours invalide");
  const repairRound = input.repairRound;
  if (
    repairRound !== undefined &&
    (!Number.isSafeInteger(repairRound) || (repairRound as number) < 0)
  )
    throw new ValidationError("Round de réparation invalide");
  if (input.manualRetry !== undefined && typeof input.manualRetry !== "boolean")
    throw new ValidationError("Mode de réessai invalide");
  const resumeMaxAttempts = creationMaxAttempts(input.maxAttempts);
  return resumeFraming(
    deps,
    actor,
    authSessionId,
    flow,
    repairRound === undefined ? 0 : (repairRound as number),
    input.manualRetry === true,
    resumeMaxAttempts,
  );
}

export async function getProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
  authSessionId: string,
): Promise<ProjectCreationPublicState> {
  const org = organizationOf(actor);
  let flow = await loadFlow(deps, actor, flowId);
  if (flow.projectId !== null || flow.status === "creating") return publicState(deps, actor, flow);
  // Recover an already persisted D2 revision if the application response/update was lost.
  const current = await deps.framing.revisions.getCurrent(org, actor.id, flow.id);
  if (
    current &&
    (flow.revisionId !== current.id ||
      flow.revisionDigest !== current.canonicalDigest ||
      (current.status === "confirmed" &&
        ["described", "revision_ready", "needs_clarification"].includes(flow.status)))
  ) {
    flow = await deps.flows.update(org, actor.id, flow.id, flow.stateToken, {
      revisionId: current.id,
      revisionNumber: current.revisionNumber,
      revisionDigest: current.canonicalDigest,
      status: statusForRevision(current),
      generationHash: null,
      rendering: null,
      selectedTemplate: null,
      planBasisHash: null,
      planHash: null,
      choices: [],
      errorCode: null,
    });
  }
  if (
    (flow.status === "plan_ready" || flow.status === "choices_required") &&
    flow.generationHash !== null &&
    flow.planBasisHash !== null
  ) {
    const generation = await deps.generation.store.find(
      generationKey(org, actor.id, flow.id, flow.generationHash),
    );
    if (
      generation?.bundle &&
      generation.status === "spec_valid" &&
      current?.id === generation.revision?.id &&
      current?.status === "confirmed"
    ) {
      deps.observe?.("plan");
      const resolved = await resolveProjectFinalPlan(
        flow.status === "choices_required" ? creationReview(deps.preview, flow) : deps.preview,
        actor,
        authSessionId,
        JSON.stringify({
          bundle: generation.bundle,
          choices: flow.choices,
          ...(flow.choices.length > 0 ? { basisHash: flow.planBasisHash } : {}),
        }),
        undefined,
        (planHash) => deps.signPlanReceipt(actor, authSessionId, planHash),
      );
      // Resume an older wizard paused solely on technical choices. A changed
      // basis still forces a fresh review. Never confirm or commit on a GET.
      if (
        resolved.ok &&
        flow.status === "choices_required" &&
        resolved.draft.basisHash === flow.planBasisHash &&
        resolved.plan.status === "confirmation_required"
      ) {
        assertReuseOperations(generation, resolved.plan);
        const ready = await deps.flows.update(org, actor.id, flow.id, flow.stateToken, {
          status: "plan_ready",
          planHash: resolved.plan.planHash,
          choices: reviewedChoices(resolved.draft),
          errorCode: null,
        });
        return publicState(deps, actor, ready, { resolved });
      }
      if (
        resolved.ok &&
        resolved.draft.basisHash === flow.planBasisHash &&
        ((flow.status === "plan_ready" &&
          resolved.plan.status === "confirmation_required" &&
          resolved.plan.planHash === flow.planHash) ||
          (flow.status === "choices_required" && resolved.plan.status === "choices_required"))
      ) {
        if (resolved.plan.status === "confirmation_required")
          assertReuseOperations(generation, resolved.plan);
        return publicState(deps, actor, flow, { resolved });
      }
    }
    // Never display a newly computed summary under an older confirmation token.
    flow = await deps.flows.update(org, actor.id, flow.id, flow.stateToken, {
      status: "composed",
      planHash: null,
      planBasisHash: null,
      choices: [],
      errorCode: "plan_changed",
    });
  }
  // A confirmed draft can outlive a catalog or compatibility change.
  // Refresh display options only, without modifying the revision or calling AI.
  return publicState(deps, actor, flow, { refreshOptions: flow.status === "confirmed" });
}

export type ProjectCreationTemplateOptionsPage = Readonly<{
  options: readonly ReturnType<typeof publicTemplateOption>[];
  page: TemplateOptionsPageInfo;
}>;

/** Pagination lecture seule des modèles visuels du parcours courant : aucun
 * appel IA, aucune modification de révision ni de flux. */
export async function listProjectCreationTemplateOptions(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
  rawCursor?: string | null,
  rawVersions?: string | null,
): Promise<ProjectCreationTemplateOptionsPage> {
  const flow = await loadFlow(deps, actor, flowId);
  if (flow.revisionId === null)
    throw new ValidationError("Aucune révision de cadrage n’est disponible.");
  const revision = await deps.framing.revisions.getById(
    organizationOf(actor),
    actor.id,
    flow.id,
    flow.revisionId,
  );
  if (revision === null) throw new ConflictError("La révision du parcours est introuvable.");
  if (
    rawVersions !== undefined &&
    rawVersions !== null &&
    rawVersions !== "latest" &&
    rawVersions !== "all"
  )
    throw new ValidationError("Mode de versions invalide");
  const versions: TemplateVersionsMode = rawVersions === "all" ? "all" : "latest";
  const all = (
    await recommendProjectTemplates(deps.framing, actor, revision, revision.framing, {
      limit: Number.MAX_SAFE_INTEGER,
      versions,
    })
  ).recommendations;
  const { items, page } = pageTemplateRecommendations(all, revision.id, rawCursor, versions);
  return { options: items.map(publicTemplateOption), page };
}

export async function answerProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
  rawInput: unknown,
): Promise<ProjectCreationPublicState> {
  const flow = await loadFlow(deps, actor, flowId);
  rawInput = transitionInput(flow, rawInput);
  if (
    rawInput === null ||
    typeof rawInput !== "object" ||
    Array.isArray(rawInput) ||
    Object.keys(rawInput as Record<string, unknown>).some(
      (key) =>
        ![
          "expectedRevision",
          "questionId",
          "answer",
          "repairRound",
          "manualRetry",
          "maxAttempts",
        ].includes(key),
    )
  )
    throw new ValidationError("Réponse de clarification invalide");
  const input = rawInput as Partial<AnswerProjectCreationQuestionInput>;
  if (
    !Number.isInteger(input.expectedRevision) ||
    typeof input.questionId !== "string" ||
    typeof input.answer !== "string"
  )
    throw new ValidationError("Réponse de clarification invalide");
  const repairRound = (rawInput as { repairRound?: unknown }).repairRound;
  if (
    repairRound !== undefined &&
    (!Number.isSafeInteger(repairRound) || (repairRound as number) < 0)
  )
    throw new ValidationError("Round de réparation invalide");
  const answerManualRetry = (rawInput as { manualRetry?: unknown }).manualRetry;
  if (answerManualRetry !== undefined && typeof answerManualRetry !== "boolean")
    throw new ValidationError("Mode de réessai invalide");
  const answerMaxAttempts = creationMaxAttempts(
    (rawInput as { maxAttempts?: unknown }).maxAttempts,
  );
  const result = await answerProjectCreationQuestion(deps.framing, actor, {
    sessionId: flow.id,
    expectedRevision: input.expectedRevision as number,
    questionId: input.questionId,
    answer: input.answer,
    useExistingResources: flow.useExistingResources,
    ...(repairRound === undefined ? {} : { repairRound: repairRound as number }),
    ...(answerManualRetry === true ? { manualRetry: true } : {}),
    ...(answerMaxAttempts === undefined ? {} : { maxAttempts: answerMaxAttempts }),
  });
  const updated = await deps.flows.update(
    organizationOf(actor),
    actor.id,
    flow.id,
    flow.stateToken,
    {
      revisionId: result.revision.id,
      revisionNumber: result.revision.revisionNumber,
      revisionDigest: result.revision.canonicalDigest,
      status: statusForFramingResult(result),
      rendering: null,
      selectedTemplate: null,
      generationHash: null,
      planBasisHash: null,
      planHash: null,
      choices: [],
      errorCode: null,
    },
  );
  deps.observe?.("revision", {
    tone: "ok",
    metrics: {
      questions: result.framing.openQuestions.length,
    },
  });
  return publicState(deps, actor, updated);
}

function canReviewCapabilities(flow: ProjectCreationFlow) {
  return (
    flow.projectId === null &&
    ["needs_clarification", "revision_ready", "confirmed", "composed", "failed"].includes(
      flow.status,
    )
  );
}

export async function selectProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
  rawInput: unknown,
): Promise<ProjectCreationPublicState> {
  const flow = await loadFlow(deps, actor, flowId);
  const input = transitionInput(flow, rawInput);
  if (typeof input.expectedRevision !== "number" || !Number.isInteger(input.expectedRevision))
    throw new ValidationError("Choix de clarification invalide");
  const expectedRevision = input.expectedRevision;
  let result: ProjectFramingResult;
  if (
    Object.keys(input).length === 3 &&
    Object.hasOwn(input, "presentation") &&
    Object.hasOwn(input, "values")
  ) {
    if (flow.revisionNumber !== expectedRevision) throw new ConflictError("Parcours modifié.");
    result = await saveGuidedPresentation(
      deps.framing,
      actor,
      flow.id,
      expectedRevision,
      input.presentation,
      input.values,
    );
  } else if (input.reviewCapabilities === true && Object.keys(input).length === 2) {
    if (
      !canReviewCapabilities(flow) ||
      !flow.revisionId ||
      flow.revisionNumber !== expectedRevision
    )
      throw new ConflictError("Parcours modifié. Rechargez avant de continuer.");
    result = await reviewPreviousCapabilities(deps.framing, actor, {
      sessionId: flow.id,
      revisionId: flow.revisionId,
      expectedRevision,
    });
  } else {
    if (
      Object.keys(input).length !== 3 ||
      typeof input.questionId !== "string" ||
      typeof input.optionId !== "string"
    )
      throw new ValidationError("Choix de clarification invalide");
    result = await selectProjectCreationOption(deps.framing, actor, {
      sessionId: flow.id,
      expectedRevision,
      questionId: input.questionId,
      optionId: input.optionId,
    });
  }
  const updated = await deps.flows.update(
    organizationOf(actor),
    actor.id,
    flow.id,
    flow.stateToken,
    {
      revisionId: result.revision.id,
      revisionNumber: result.revision.revisionNumber,
      revisionDigest: result.revision.canonicalDigest,
      status: statusForFramingResult(result),
      rendering: null,
      selectedTemplate: null,
      generationHash: null,
      planBasisHash: null,
      planHash: null,
      choices: [],
      errorCode: null,
    },
  );
  deps.observe?.("revision", {
    tone: "ok",
    metrics: {
      questions: result.framing.openQuestions.length,
    },
  });
  return publicState(deps, actor, updated);
}

export async function confirmProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
  rawInput: unknown,
): Promise<ProjectCreationPublicState> {
  const flow = await loadFlow(deps, actor, flowId);
  rawInput = transitionInput(flow, rawInput);
  if (
    rawInput === null ||
    typeof rawInput !== "object" ||
    Array.isArray(rawInput) ||
    Object.keys(rawInput as Record<string, unknown>).some(
      (key) => !["revisionId", "expectedRevision", "acceptedDeferred"].includes(key),
    )
  )
    throw new ValidationError("Confirmation de cadrage invalide");
  const input = rawInput as Partial<ConfirmProjectCreationRevisionInput>;
  if (
    typeof input.revisionId !== "string" ||
    !Number.isInteger(input.expectedRevision) ||
    (input.acceptedDeferred !== undefined &&
      (!Array.isArray(input.acceptedDeferred) ||
        input.acceptedDeferred.some((entry) => typeof entry !== "string")))
  )
    throw new ValidationError("Confirmation de cadrage invalide");
  const result = await confirmProjectCreationRevision(deps.framing, actor, {
    sessionId: flow.id,
    revisionId: input.revisionId,
    expectedRevision: input.expectedRevision as number,
    ...(input.acceptedDeferred === undefined ? {} : { acceptedDeferred: input.acceptedDeferred }),
  });
  const updated = await deps.flows.update(
    organizationOf(actor),
    actor.id,
    flow.id,
    flow.stateToken,
    {
      revisionId: result.revision.id,
      revisionNumber: result.revision.revisionNumber,
      revisionDigest: result.revision.canonicalDigest,
      status: "confirmed",
      generationHash: null,
      planBasisHash: null,
      planHash: null,
      choices: [],
      errorCode: null,
    },
  );
  return publicState(deps, actor, updated);
}

export async function composeProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flowId: string,
  rawInput: unknown,
  context?: Readonly<{ executionId?: string }>,
): Promise<ProjectCreationPublicState> {
  const organizationId = organizationOf(actor);
  const flow = await loadFlow(deps, actor, flowId);
  rawInput = transitionInput(flow, rawInput);
  if (
    rawInput === null ||
    typeof rawInput !== "object" ||
    Array.isArray(rawInput) ||
    Object.keys(rawInput as Record<string, unknown>).some(
      (key) =>
        ![
          "revisionId",
          "rendering",
          "repairRound",
          "manualRetry",
          "maxAttempts",
          "collectionTarget",
          "reusePreparation",
          "adjustment",
        ].includes(key),
    )
  )
    throw new ValidationError("Composition de projet invalide");
  const input = rawInput as { revisionId?: unknown; rendering?: unknown };
  if (typeof input.revisionId !== "string" || !UUID.test(input.revisionId))
    throw new ValidationError("Composition de projet invalide");
  let rendering: ProjectCreationRendering;
  if (
    input.rendering !== null &&
    typeof input.rendering === "object" &&
    !Array.isArray(input.rendering) &&
    (input.rendering as { mode?: unknown }).mode === "native" &&
    Object.keys(input.rendering as Record<string, unknown>).length === 1
  ) {
    rendering = { mode: "native" };
  } else if (
    input.rendering !== null &&
    typeof input.rendering === "object" &&
    !Array.isArray(input.rendering) &&
    (input.rendering as { mode?: unknown }).mode === "template" &&
    ["publisherId", "key", "version"].every(
      (key) => typeof (input.rendering as Record<string, unknown>)[key] === "string",
    ) &&
    Object.keys(input.rendering as Record<string, unknown>).every((key) =>
      ["mode", "publisherId", "key", "version"].includes(key),
    )
  ) {
    const source = input.rendering as {
      publisherId: string;
      key: string;
      version: string;
    };
    rendering = {
      mode: "template",
      publisherId: source.publisherId,
      key: source.key,
      version: source.version,
    };
  } else throw new ValidationError("Mode de rendu de projet invalide");
  const current = await deps.framing.revisions.getConfirmedCurrent(
    organizationId,
    actor.id,
    flow.id,
    input.revisionId,
  );
  if (current === null)
    throw new ConflictError("La révision confirmée n'est plus courante. Rechargez le parcours.");
  if (needsCapabilityReview(current))
    throw new ConflictError("Actualisez le cadrage avant de préparer le projet.");
  const rawRepairRound = (rawInput as { repairRound?: unknown }).repairRound;
  if (
    rawRepairRound !== undefined &&
    (!Number.isSafeInteger(rawRepairRound) || (rawRepairRound as number) < 0)
  )
    throw new ValidationError("Round de réparation invalide");
  const rawManualRetry = (rawInput as { manualRetry?: unknown }).manualRetry;
  if (rawManualRetry !== undefined && typeof rawManualRetry !== "boolean")
    throw new ValidationError("Mode de réessai invalide");
  const composeMaxAttempts = creationMaxAttempts(
    (rawInput as { maxAttempts?: unknown }).maxAttempts,
  );
  const executionId = context?.executionId ?? deps.executionId;
  const target = (rawInput as { collectionTarget?: unknown }).collectionTarget;
  if (
    target !== undefined &&
    (typeof target !== "string" ||
      !target ||
      target.length > 80 ||
      rawManualRetry === true ||
      flow.status !== "composed" ||
      !flow.generationHash ||
      flow.revisionId !== current.id)
  )
    throw new ValidationError("Sélection de collecte invalide.");
  const reuse = (rawInput as { reusePreparation?: unknown }).reusePreparation;
  if (
    reuse !== undefined &&
    (reuse !== true ||
      !flow.generationHash ||
      flow.revisionId !== current.id ||
      flow.rendering !== "template" ||
      rendering.mode !== "template" ||
      rawManualRetry === true ||
      target !== undefined ||
      rawRepairRound !== undefined ||
      !["composed", "plan_ready", "choices_required"].includes(flow.status))
  )
    throw new ValidationError("Reprise de présentation invalide.");
  const adjustment = (rawInput as Record<string, unknown>).adjustment;
  if (
    adjustment !== undefined &&
    (!flow.generationHash ||
      flow.revisionId !== current.id ||
      Object.keys(rawInput as object).length !== 3 ||
      !["composed", "plan_ready", "choices_required"].includes(flow.status))
  )
    throw new ValidationError("Modification de préparation invalide.");
  const generationInput: GenerateProjectSpecInput = {
    ...(adjustment !== undefined && flow.generationHash
      ? { monitoringEdit: { sourceHash: flow.generationHash, command: adjustment } }
      : {}),
    ...(reuse === true && flow.generationHash
      ? { presentationSourceHash: flow.generationHash }
      : {}),
    ...(typeof target === "string" && flow.generationHash
      ? { collectionSelection: { sourceHash: flow.generationHash, key: target } }
      : {}),
    useExistingResources: flow.useExistingResources,
    sessionId: flow.id,
    revisionId: current.id,
    ...(executionId === undefined ? {} : { executionId }),
    ...(rawRepairRound === undefined ? {} : { repairRound: rawRepairRound as number }),
    ...(rawManualRetry === true ? { manualRetry: true } : {}),
    ...(composeMaxAttempts === undefined ? {} : { maxAttempts: composeMaxAttempts }),
    ...(rendering.mode === "template"
      ? {
          selectedTemplate: {
            publisherId: rendering.publisherId,
            key: rendering.key,
            version: rendering.version,
            confirmed: true,
          },
        }
      : {}),
  };
  const generated = await generateProjectSpec(deps.generation, actor, generationInput);
  if (generated.generationHash === null) {
    deps.observe?.("blocked", { tone: "error" });
    const blockers = blockersFromGeneration(generated);
    // Un refus préalable ne remplace jamais la dernière composition du parcours.
    throw new ValidationError(blockers[0] ?? "Le projet ne peut pas être préparé avec ces choix.");
  }
  const updated = await deps.flows.update(
    organizationId,
    actor.id,
    flow.id,
    flow.stateToken,
    {
      generationHash: generated.generationHash,
      revisionId: current.id,
      revisionNumber: current.revisionNumber,
      revisionDigest: generated.revision?.canonicalDigest ?? current.canonicalDigest,
      rendering: rendering.mode,
      selectedTemplate:
        rendering.mode === "template"
          ? {
              publisherId: rendering.publisherId,
              key: rendering.key,
              version: rendering.version,
            }
          : null,
      status: "composed",
      planBasisHash: null,
      planHash: null,
      choices: [],
      errorCode: null,
    },
    generated.reusedResources,
  );
  return publicState(deps, actor, updated);
}

export async function resolveProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  authSession: Session,
  flowId: string,
  rawInput: unknown,
): Promise<ProjectCreationPublicState> {
  const organizationId = organizationOf(actor);
  const flow = await loadFlow(deps, actor, flowId);
  rawInput = transitionInput(flow, rawInput);
  if (flow.generationHash === null || flow.revisionId === null || flow.revisionDigest === null)
    throw new ConflictError("Composez d'abord le projet.");
  if (
    rawInput === null ||
    typeof rawInput !== "object" ||
    Array.isArray(rawInput) ||
    Object.keys(rawInput as Record<string, unknown>).some((key) => !["choices"].includes(key))
  )
    throw new ValidationError("Résolution de projet invalide");
  const rawChoices = (rawInput as { choices?: unknown }).choices;
  if (
    rawChoices !== undefined &&
    (!Array.isArray(rawChoices) ||
      rawChoices.some(
        (choice) =>
          choice === null ||
          typeof choice !== "object" ||
          Array.isArray(choice) ||
          typeof (choice as { key?: unknown }).key !== "string" ||
          typeof (choice as { action?: unknown }).action !== "string",
      ))
  )
    throw new ValidationError("Choix de résolution invalides");
  const choices = (rawChoices ?? []) as ProjectDecisionChoice[];
  if (choices.length > 0 && flow.planBasisHash === null)
    throw new ConflictError("Résolvez d'abord les dépendances du projet.");
  const current = await deps.framing.revisions.getConfirmedCurrent(
    organizationId,
    actor.id,
    flow.id,
    flow.revisionId,
  );
  if (current === null || current.canonicalDigest !== flow.revisionDigest)
    throw new ConflictError("La révision confirmée n'est plus courante.");
  const generation = await deps.generation.store.find(
    generationKey(organizationId, actor.id, flow.id, flow.generationHash),
  );
  if (generation === null || generation.bundle === null || generation.status !== "spec_valid")
    throw new ConflictError("La génération persistée n'est plus disponible ou valide.");
  if (
    generation.revision?.id !== flow.revisionId ||
    generation.revision.canonicalDigest !== flow.revisionDigest ||
    !generation.revision.current
  )
    throw new ConflictError("La génération ne correspond plus à la révision confirmée.");
  assertTransferPrepared(current.framing.transferModelRef, generation.bundle.spec);
  const text = JSON.stringify({
    bundle: generation.bundle,
    choices,
    ...(choices.length > 0 && flow.planBasisHash !== null ? { basisHash: flow.planBasisHash } : {}),
  });
  deps.observe?.("plan");
  // Review only. A receipt can only be issued during the explicit commit.
  const resolved = await inspectProjectFinalPlan(
    creationReview(deps.preview, flow),
    actor,
    authSession.id,
    text,
  );
  if (!resolved.ok) {
    if (resolved.status === 409)
      throw new ConflictError("Le plan a changé. Rechargez le parcours.");
    throw new ValidationError("Le projet ne peut pas être résolu avec ces choix.");
  }
  if (resolved.plan.status === "blocked" || resolved.plan.status === "resolution_required") {
    deps.observe?.("blocked", { tone: "error" });
    throw new ValidationError(reviewGuidance(resolved.preview.diagnostics));
  }
  if (resolved.plan.status === "choices_required") {
    const updated = await deps.flows.update(organizationId, actor.id, flow.id, flow.stateToken, {
      planBasisHash: resolved.draft.basisHash,
      planHash: null,
      choices: [],
      status: "choices_required",
      errorCode: null,
    });
    return publicState(deps, actor, updated, {
      resolved,
    });
  }
  if (resolved.plan.status === "confirmation_required") {
    assertReuseOperations(generation, resolved.plan);
    const updated = await deps.flows.update(organizationId, actor.id, flow.id, flow.stateToken, {
      planBasisHash: resolved.draft.basisHash,
      planHash: resolved.plan.planHash,
      choices: reviewedChoices(resolved.draft),
      status: "plan_ready",
      errorCode: null,
    });
    return publicState(deps, actor, updated, { resolved });
  }
  throw new ValidationError("Le plan final doit être confirmé via le parcours de création.");
}

function assertReuseOperations(
  generation: ProjectSpecGenerationResult,
  plan: Extract<
    ProjectResolutionPlan,
    { status: "confirmation_required" | "ready" | "confirmed_requires_secrets" }
  >,
): void {
  for (const resource of generation.reusedResources) {
    if (
      !plan.operations.some(
        (operation) =>
          operation.action === "reuse_model" &&
          "ref" in operation.subject &&
          operation.subject.kind === "model" &&
          operation.subject.ref === resource.portableRef,
      )
    )
      throw new ConflictError(
        "Une ressource à réutiliser ne peut plus être conservée. Révisez le projet.",
      );
  }
}

function assertTransferPrepared(
  required: string | undefined,
  spec: import("@/domain/project-bundle/contracts").ProjectSpec,
) {
  if (
    required &&
    (!spec.webhooks.length ||
      !spec.webhooks.some(
        (h) =>
          h.ref === "transfer-validation" &&
          spec.project.config.fiches.some(
            (f) => f.key === h.ficheKey && f.sourceModelRef === required,
          ),
      ))
  )
    throw new ValidationError(
      "Sélectionnez les champs à transmettre après validation avant de vérifier le projet.",
    );
}

export function transferSlots(refs: readonly string[], value: unknown) {
  if (!refs.length && value === undefined) return [];
  const invalid = () =>
    new ValidationError(
      "Indiquez une adresse HTTPS publique sans identifiant, paramètres ou fragment.",
    );
  if (
    refs.length !== 1 ||
    refs[0] !== DESTINATION_SLOT ||
    typeof value !== "string" ||
    value.length > 1500 ||
    !URL.canParse(value)
  )
    throw invalid();
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    hostnameBlocked(host) ||
    (isIP(host) && isPrivateWebhookAddress(host))
  )
    throw invalid();
  return [{ ref: DESTINATION_SLOT, value: url.href }];
}

export async function commitProjectCreation(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  authSession: Session,
  flowId: string,
  rawInput: unknown,
): Promise<ProjectCreationPublicState> {
  const organizationId = organizationOf(actor);
  const flow = await loadFlow(deps, actor, flowId);
  if (
    rawInput === null ||
    typeof rawInput !== "object" ||
    Array.isArray(rawInput) ||
    Object.keys(rawInput).some((k) => !["expectedState", "destination"].includes(k)) ||
    typeof (rawInput as { expectedState?: unknown }).expectedState !== "string" ||
    !UUID.test((rawInput as { expectedState: string }).expectedState)
  )
    throw new ValidationError("Confirmation du récapitulatif requise");
  if (flow.projectId !== null) {
    deps.observe?.("replay", { tone: "ok" });
    return publicState(deps, actor, flow);
  }
  transitionInput(flow, rawInput);
  if (
    flow.status !== "plan_ready" ||
    flow.planHash === null ||
    flow.planBasisHash === null ||
    flow.generationHash === null ||
    flow.revisionId === null ||
    flow.revisionNumber === null ||
    flow.revisionDigest === null
  )
    throw new ConflictError("Le plan final n'est pas prêt à être confirmé.");
  const current = await deps.framing.revisions.getConfirmedCurrent(
    organizationId,
    actor.id,
    flow.id,
    flow.revisionId,
  );
  if (
    current === null ||
    current.revisionNumber !== flow.revisionNumber ||
    current.canonicalDigest !== flow.revisionDigest
  )
    throw new ConflictError("La révision confirmée a changé. Relancez la préparation.");
  const generation = await deps.generation.store.find(
    generationKey(organizationId, actor.id, flow.id, flow.generationHash),
  );
  if (generation === null || generation.bundle === null || generation.status !== "spec_valid")
    throw new ConflictError("La génération persistée n'est plus disponible.");
  if (
    generation.revision?.id !== flow.revisionId ||
    generation.revision.canonicalDigest !== flow.revisionDigest ||
    !generation.revision.current
  )
    throw new ConflictError("La génération ne correspond plus à la révision confirmée.");
  assertTransferPrepared(current.framing.transferModelRef, generation.bundle.spec);
  const choices = flow.choices as ProjectDecisionChoice[];
  const body = {
    bundle: generation.bundle,
    choices,
    basisHash: flow.planBasisHash,
    confirmPlanHash: flow.planHash,
  };
  deps.observe?.("confirm");
  const confirmed = await resolveProjectFinalPlan(
    deps.preview,
    actor,
    authSession.id,
    JSON.stringify(body),
    undefined,
    (planHash) => deps.signPlanReceipt(actor, authSession.id, planHash),
  );
  if (!confirmed.ok) throw new ConflictError("Le plan final a changé. Rechargez le parcours.");
  if (
    (confirmed.plan.status !== "ready" && confirmed.plan.status !== "confirmed_requires_secrets") ||
    confirmed.plan.planHash !== flow.planHash ||
    confirmed.plan.confirmation === undefined
  )
    throw new ConflictError("Le plan final n'est plus confirmable.");
  const secretValues = transferSlots(
    confirmed.plan.requiredSecretRefs,
    (rawInput as Record<string, unknown>).destination,
  );
  assertReuseOperations(generation, confirmed.plan);
  const facts: CommitFactRevalidationInput = {
    organizationId,
    actorId: actor.id,
    flowId: flow.id,
    stateToken: flow.stateToken,
    revisionId: flow.revisionId,
    revisionNumber: flow.revisionNumber,
    revisionDigest: flow.revisionDigest,
    generationHash: flow.generationHash,
    planHash: flow.planHash,
    planBasisHash: flow.planBasisHash,
    commitIdempotencyKey: flow.commitIdempotencyKey,
    expectedResources: generation.reusedResources,
  };
  // No pre-commit 'creating' write. The native transaction owns both journal
  // and flow completion; an exception cannot leave an orphaned workflow state.
  deps.observe?.("write");
  const result = await deps.commit({
    actor,
    session: authSession,
    rawInput: {
      bundle: generation.bundle,
      choices,
      basisHash: flow.planBasisHash,
      planHash: flow.planHash,
      confirmation: confirmed.plan.confirmation,
      idempotencyKey: flow.commitIdempotencyKey,
      secretValues,
    },
    options: { route: "ai_creation", facts },
  });
  deps.observe?.("verifyCommit");
  const completed = await loadFlow(deps, actor, flow.id);
  if (completed.status !== "created" || completed.projectId !== result.projectId)
    throw new ConflictError("Résultat de commit incohérent avec le parcours");
  return publicState(deps, actor, completed);
}

async function publicState(
  deps: ProjectCreationOrchestratorDependencies,
  actor: Actor,
  flow: ProjectCreationFlow,
  transient?: {
    refreshOptions?: boolean;
    resolved?: Awaited<ReturnType<typeof resolveProjectFinalPlan>>;
  },
): Promise<ProjectCreationPublicState> {
  const organizationId = organizationOf(actor);
  let revision: ProjectCreationRevision | null = null;
  if (flow.revisionId !== null) {
    revision = await deps.framing.revisions.getById(
      organizationId,
      actor.id,
      flow.id,
      flow.revisionId,
    );
  }
  let activeRendering: ReturnType<typeof renderingPolicy> | null = null;
  let revisionPublic: ProjectCreationPublicState["revision"] = null;
  if (revision !== null) {
    const liveOptions = revision.status === "confirmed" || transient?.refreshOptions === true;
    const options = liveOptions
      ? (
          await recommendProjectTemplates(deps.framing, actor, revision, revision.framing, {
            limit: Number.MAX_SAFE_INTEGER,
            versions: "latest",
          })
        ).recommendations
      : revision.recommendations;
    if (
      flow.status === "composed" &&
      revision.status === "confirmed" &&
      !needsCapabilityReview(revision)
    ) {
      const selected = flow.selectedTemplate;
      if (flow.rendering === "native")
        activeRendering = renderingPolicy(revision, null, deps.framing.inventory.chatViewsEnabled);
      else if (selected) {
        const match = (t: ProjectTemplateRecommendation) =>
          t.identity.publisherId === selected.publisherId &&
          t.identity.key === selected.key &&
          t.identity.version === selected.version;
        const current =
          options.find(match) ??
          (
            await recommendProjectTemplates(deps.framing, actor, revision, revision.framing, {
              limit: Number.MAX_SAFE_INTEGER,
              versions: "all",
            })
          ).recommendations.find(match);
        if (current?.technical && publicTemplateOption(current).selectable)
          activeRendering = renderingPolicy(
            revision,
            current.technical,
            deps.framing.inventory.chatViewsEnabled,
          );
      }
    }
    const paged = pageTemplateRecommendations(options, revision.id, null, "latest");
    revisionPublic = {
      id: revision.id,
      number: revision.revisionNumber,
      status: revision.status,
      brief: revision.brief,
      framing: revision.framing,
      guided: revision.provenance.guided,
      changes: revision.provenance.changes ?? [],
      acceptedDeferred: revision.deferredAccepted,
      templateOptions: paged.items.map(publicTemplateOption),
      templateOptionsPage: paged.page,
      reviewCapabilities: canReviewCapabilities(flow) && needsCapabilityReview(revision),
      nativeRendering: nativeRendering(revision, deps.framing.inventory.chatViewsEnabled),
    };
  }
  let composition: ProjectCreationPublicState["composition"] = null;
  let plan: ProjectCreationPublicState["plan"] = null;
  if (flow.generationHash !== null) {
    const generation = await deps.generation.store.find(
      generationKey(organizationId, actor.id, flow.id, flow.generationHash),
    );
    if (generation !== null) {
      const spec = generation.bundle?.spec;
      if (transient?.resolved?.ok) {
        const resolved = transient.resolved;
        const choices = publicChoices(resolved);
        if (resolved.plan.status === "choices_required") {
          plan = { status: "choices_required", choices, summary: [] };
        } else if (resolved.plan.status === "confirmation_required") {
          const selected = flow.selectedTemplate;
          const option =
            selected &&
            revisionPublic?.templateOptions.find(
              (t) =>
                t.publisherId === selected.publisherId &&
                t.key === selected.key &&
                t.version === selected.version,
            );
          const name = selected ? `${option?.name || selected.key} (${selected.version})` : null;
          plan = {
            status: "plan_ready",
            choices: [],
            summary: planSummary(resolved.plan, name, spec !== undefined && hasInertSources(spec)),
          };
        }
      }

      const targets =
        revision &&
        activeRendering &&
        generation.revision?.id === revision.id &&
        generation.revision.canonicalDigest === revision.canonicalDigest
          ? collectionOptions(generation, revision, activeRendering)
          : [];
      const compatible = activeRendering !== null && activeRendering.issues.length === 0;
      const oldCollection =
        compatible &&
        generation.specValid &&
        !targets.length &&
        generation.coverage.capabilities?.some((c) => c.reason === "template_form_missing");
      composition = {
        ready: generation.status === "spec_valid",
        ...(spec && generation.status === "spec_valid"
          ? {
              monitoring: monitoringSummary(
                spec,
                actorCan(actor, "webhooks:create"),
                revision?.framing.transferModelRef,
              ),
            }
          : {}),
        rendering: flow.rendering,
        template: flow.selectedTemplate,
        blockers: targets.length
          ? ["Choisissez la fiche qui recevra les demandes."]
          : oldCollection
            ? [
                "Le rendu accepte la collecte, mais la préparation enregistrée ne contient pas de fiche de collecte utilisable.",
              ]
            : blockersFromGeneration(generation),
        collectionOptions: targets,
        retryDraft:
          compatible &&
          !targets.length &&
          generation.status === "blocked" &&
          generation.coverage.blocking.length > 0 &&
          generation.coverage.blocking.every(
            (gap) =>
              coverageGapCategory(gap, generation.coverage) === "draft" ||
              (oldCollection &&
                gap.code === "capability_not_covered" &&
                generation.coverage.capabilities?.some(
                  (c) =>
                    gap.path === `/coverage/capabilities/${c.capability}` &&
                    c.reason === "template_form_missing",
                )),
          ),
        resources: {
          displays:
            spec?.bindings.flatMap((b) =>
              b.mode === "fiche_model"
                ? [
                    String(b.contractKey) +
                      " ← " +
                      (spec.dependencies.models.find((m) => m.ref === b.modelRef)?.definition
                        .label ?? "Fiche"),
                  ]
                : [],
            ) ?? [],
          receives: targets.length
            ? []
            : (spec?.project.config.fiches.map(
                (f) =>
                  spec.dependencies.models.find((m) => m.ref === f.sourceModelRef)?.definition
                    .label ?? f.key,
              ) ?? []),
          models: spec?.dependencies.models.map((model) => model.definition.label) ?? [],
          views: spec?.businessViews.map((view) => view.title) ?? [],
          reusedModels:
            generation.reusedResources
              ?.filter((resource) => resource.kind === "model")
              .map((resource) => resource.nativeKey) ?? [],
        },
      };
    }
  }
  return {
    flowId: flow.id,
    stateToken: flow.stateToken,
    status: flow.status,
    ...(flow.errorCode === "plan_changed" ? { reviewChanged: true } : {}),
    request: flow.request,
    useExistingResources: flow.useExistingResources,
    readiness:
      revision === null
        ? null
        : computeCreationReadiness(
            {
              brief: revision.brief,
              framing: revision.framing,
              acceptedDeferred: revision.deferredAccepted,
              revision: { status: revision.status },
            },
            revision.framing.resourceIntents ?? [],
          ),
    revision: revisionPublic,
    composition,
    plan,
    project:
      flow.projectId === null
        ? null
        : {
            id: flow.projectId,
            previewPath: `/liens/${flow.projectId}/apercu`,
            configurationPath: `/liens/${flow.projectId}/modifier`,
            activationPath: "/liens",
          },
  };
}
