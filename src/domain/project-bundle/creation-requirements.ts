import type { ProjectFramingDraft, ProjectFramingUnsupportedPromise } from "./brief-framing";
import type { ProjectBrief } from "./contracts";
import {
  type ProjectDecisionState,
  type ProjectResourceIntent,
  resolveProjectDecisionState,
} from "./creation-decisions";

export type CreationRequirementKind = "decision" | "question" | "selection" | "deferred_acceptance";

export type CreationFramingInput = Readonly<{
  brief: ProjectBrief;
  framing: ProjectFramingDraft["framing"];
  acceptedDeferred?: readonly ProjectFramingUnsupportedPromise[];
  revision?: Readonly<{ status?: "proposed" | "confirmed" | "superseded" }> | null;
}>;

export type CreationRequirement = Readonly<{
  id: string;
  kind: CreationRequirementKind;
  requiredWhen: (state: ProjectDecisionState, framing: CreationFramingInput) => boolean;
  satisfiedBy: (state: ProjectDecisionState, framing: CreationFramingInput) => boolean;
  actionCode: string;
  legacyErrorCodes: readonly string[];
}>;

export type RequirementGap = Readonly<{
  code: string;
  actionCode: string;
  parameter?: string;
  legacyErrorCodes: readonly string[];
}>;

export type RequirementAction = Readonly<{
  code: string;
  parameter?: string;
}>;

export type CreationReadinessStatus =
  | "described"
  | "needs_information"
  | "contradiction"
  | "ready_to_confirm"
  | "confirmed"
  | "ready_to_prepare"
  | "blocked";

export type CreationReadiness = Readonly<{
  status: CreationReadinessStatus;
  missing: readonly RequirementGap[];
  contradictions: readonly RequirementGap[];
  optional: readonly RequirementGap[];
  openQuestions: number;
  requiresDeferredAcceptance: boolean;
  canConfirm: boolean;
  canPrepare: boolean;
  next: RequirementGap | null;
  actions: readonly RequirementAction[];
}>;

export type CreationReadinessOptions = Readonly<{
  confirmed?: boolean;
  deferredAccepted?: boolean;
  legacyCriteriaFallback?: boolean;
}>;

const hasOwner = (state: ProjectDecisionState): boolean =>
  [...state.ownership.values()].includes("owner");
const requiresRegistration = (state: ProjectDecisionState): boolean =>
  hasOwner(state) || state.pageIdentification === "registered";
const hasIdentification = (framing: CreationFramingInput, surface: "page" | "widget"): boolean =>
  framing.framing.decisions.some(
    (decision) => decision.kind === "set_identification_mode" && decision.surface === surface,
  );
const deferredAccepted = (framing: CreationFramingInput): boolean => {
  if (framing.framing.feasibility !== "partial") return true;
  const deferred = framing.framing.unsupportedPromises;
  const accepted = framing.acceptedDeferred ?? [];
  return (
    deferred.length > 0 &&
    deferred.every((entry) => accepted.some((item) => item.requested === entry.requested))
  );
};

/** Registre mince V1 : uniquement des décisions structurées, critères dérivés
 * et validateurs natifs. Aucune lecture du texte libre ni heuristique. */
export function creationRequirementsFor(
  resourceIntents: readonly ProjectResourceIntent[],
): readonly CreationRequirement[] {
  const modelIntents = resourceIntents.filter((intent) => intent.kind === "model");
  return [
    {
      id: "identification.page",
      kind: "decision",
      requiredWhen: (_state, framing) => framing.framing.feasibility !== "unsupported",
      satisfiedBy: (_state, framing) => hasIdentification(framing, "page"),
      actionCode: "decision.set_identification_mode",
      legacyErrorCodes: ["decision.identification_missing"],
    },
    {
      id: "identification.widget",
      kind: "decision",
      requiredWhen: (state, framing) =>
        framing.framing.criteria.surface === "widget" || hasIdentification(framing, "widget"),
      satisfiedBy: (_state, framing) => hasIdentification(framing, "widget"),
      actionCode: "decision.set_identification_mode",
      legacyErrorCodes: ["decision.identification_missing"],
    },
    ...modelIntents.map(
      (intent): CreationRequirement => ({
        id: `ownership.${intent.ref}`,
        kind: "decision",
        requiredWhen: (_state, framing) => framing.framing.feasibility !== "unsupported",
        satisfiedBy: (state) => state.ownership.has(intent.ref),
        actionCode: "decision.set_model_ownership",
        legacyErrorCodes: ["decision.ownership_missing"],
      }),
    ),
    {
      id: "registration.policy",
      kind: "decision",
      requiredWhen: (state) => requiresRegistration(state),
      satisfiedBy: (state) => state.registration !== null,
      actionCode: "decision.set_registration_policy",
      legacyErrorCodes: ["decision.registration_missing"],
    },
    {
      id: "profile.model",
      kind: "decision",
      requiredWhen: (state) => requiresRegistration(state),
      satisfiedBy: (state) => state.profile !== null,
      actionCode: "decision.set_profile_model",
      legacyErrorCodes: ["decision.profile_missing"],
    },
    {
      id: "profile.shared",
      kind: "decision",
      requiredWhen: (state) => state.profile !== null,
      satisfiedBy: (state) =>
        state.profile !== null && state.ownership.get(state.profile.modelRef) === "shared",
      actionCode: "decision.set_model_ownership",
      legacyErrorCodes: ["decision.profile_not_shared", "decision.profile_owner"],
    },
    {
      id: "deferred.acceptance",
      kind: "deferred_acceptance",
      requiredWhen: (_state, framing) => framing.framing.feasibility === "partial",
      satisfiedBy: (_state, framing) => deferredAccepted(framing),
      actionCode: "decision.accept_deferred",
      legacyErrorCodes: ["deferred_features_not_accepted"],
    },
    {
      id: "questions.open",
      kind: "question",
      requiredWhen: (_state, framing) => framing.framing.openQuestions.length > 0,
      satisfiedBy: (_state, framing) => framing.framing.openQuestions.length === 0,
      actionCode: "decision.answer_question",
      legacyErrorCodes: ["open_questions"],
    },
  ];
}

function requirementCode(id: string): string {
  switch (id) {
    case "identification.page":
      return "requirement.identification";
    case "identification.widget":
      return "requirement.widget_identification";
    case "registration.policy":
      return "requirement.registration";
    case "profile.model":
      return "requirement.profile";
    case "profile.shared":
      return "requirement.profile_shared";
    case "deferred.acceptance":
      return "requirement.deferred_acceptance";
    case "questions.open":
      return "requirement.questions";
  }
  if (id.startsWith("ownership.")) return "requirement.ownership";
  return `requirement.${id.replace(/\./g, "_")}`;
}

function requirementParameter(
  requirement: CreationRequirement,
  state: ProjectDecisionState,
): string | undefined {
  if (requirement.id.startsWith("ownership.")) return requirement.id.slice("ownership.".length);
  if (requirement.id === "identification.widget") return "widget";
  if (requirement.id === "profile.shared") return state.profile?.modelRef;
  return undefined;
}

function gapFor(requirement: CreationRequirement, state: ProjectDecisionState): RequirementGap {
  const parameter = requirementParameter(requirement, state);
  return {
    code: requirementCode(requirement.id),
    actionCode: requirement.actionCode,
    ...(parameter === undefined ? {} : { parameter }),
    legacyErrorCodes: requirement.legacyErrorCodes,
  };
}

function actionForError(code: string): string {
  switch (code) {
    case "decision.owner_requires_registered_page":
      return "decision.set_identification_mode";
    case "decision.profile_owner":
    case "decision.profile_not_shared":
      return "decision.set_model_ownership";
    case "decision.registration_missing":
      return "decision.set_registration_policy";
    case "decision.profile_missing":
      return "decision.set_profile_model";
    case "decision.conflict":
      return "decision.resolve_conflict";
    case "decision.model_ref.unknown":
    case "decision.profile_ref.unknown":
      return "decision.declare_resource";
    default:
      return "decision.resolve_contradiction";
  }
}

/** Complétude serveur unique, dérivée du résolveur de décisions et des
 * validateurs natifs. Ne vérifie jamais le texte libre utilisateur. */
export function computeCreationReadiness(
  framing: CreationFramingInput,
  resourceIntents?: readonly ProjectResourceIntent[],
  options: CreationReadinessOptions = {},
): CreationReadiness {
  const baseFraming = framing.framing;
  const normalizedFraming = {
    ...baseFraming,
    decisions: baseFraming.decisions ?? [],
    openQuestions: baseFraming.openQuestions ?? [],
    unsupportedPromises: baseFraming.unsupportedPromises ?? [],
    resourceIntents: baseFraming.resourceIntents ?? [],
  };
  const framingView: CreationFramingInput = { ...framing, framing: normalizedFraming };
  const intents = resourceIntents ?? framingView.framing.resourceIntents;
  const confirmed = options.confirmed ?? framingView.revision?.status === "confirmed";
  const feasibility = framingView.framing.feasibility;
  const deferred = framingView.framing.unsupportedPromises;
  const accepted =
    options.deferredAccepted ?? (feasibility !== "partial" ? true : deferredAccepted(framingView));
  const effectiveAccepted =
    feasibility !== "partial"
      ? (framingView.acceptedDeferred ?? [])
      : accepted
        ? deferred
        : (framingView.acceptedDeferred ?? []);
  const requirementFraming: CreationFramingInput = {
    ...framingView,
    acceptedDeferred: effectiveAccepted,
  };
  const state = resolveProjectDecisionState(
    framingView.framing.criteria,
    framingView.framing.decisions,
    intents,
    { legacyCriteriaFallback: options.legacyCriteriaFallback === true },
  );
  const requirements = creationRequirementsFor(intents);
  const missing: RequirementGap[] = [];
  const contradictions: RequirementGap[] = [];
  const optional: RequirementGap[] = [];
  const missingStateCodes = new Set([
    "decision.ownership_missing",
    "decision.registration_missing",
    "decision.profile_missing",
  ]);
  for (const error of state.errors) {
    if (missingStateCodes.has(error)) continue;
    contradictions.push({
      code: error,
      actionCode: actionForError(error),
      ...(error === "decision.owner_requires_registered_page" ? { parameter: "page" } : {}),
      legacyErrorCodes: [error],
    });
  }
  for (const requirement of requirements) {
    if (requirement.id === "questions.open") continue;
    const required = requirement.requiredWhen(state, requirementFraming);
    const satisfied = requirement.satisfiedBy(state, requirementFraming);
    if (required && !satisfied) {
      const gap = gapFor(requirement, state);
      if (requirement.id === "profile.shared") {
        const alreadyReported = contradictions.some((entry) =>
          requirement.legacyErrorCodes.some(
            (code) => entry.code === code || entry.legacyErrorCodes.includes(code),
          ),
        );
        if (!alreadyReported) contradictions.push(gap);
      } else missing.push(gap);
    } else if (
      !required &&
      !satisfied &&
      requirement.kind === "decision" &&
      requirement.id !== "profile.shared"
    ) {
      optional.push(gapFor(requirement, state));
    }
  }
  const questionGaps: RequirementGap[] = framingView.framing.openQuestions.map((question) => ({
    code: "requirement.questions",
    actionCode: "decision.answer_question",
    parameter: question.id,
    legacyErrorCodes: ["open_questions"],
  }));
  const openQuestions = framingView.framing.openQuestions.length;
  const requiresDeferredAcceptance = feasibility === "partial";
  const canConfirm =
    feasibility !== "unsupported" &&
    contradictions.length === 0 &&
    openQuestions === 0 &&
    missing.length === 0;
  const canPrepare = canConfirm && confirmed;
  const next = contradictions[0] ?? questionGaps[0] ?? missing[0] ?? null;
  const status: CreationReadinessStatus =
    feasibility === "unsupported"
      ? "blocked"
      : contradictions.length > 0
        ? "contradiction"
        : openQuestions > 0 || missing.length > 0
          ? "needs_information"
          : confirmed
            ? canPrepare
              ? "ready_to_prepare"
              : "confirmed"
            : canConfirm
              ? "ready_to_confirm"
              : "needs_information";
  const actions: RequirementAction[] = [];
  const addAction = (entry: RequirementAction): void => {
    if (!actions.some((item) => item.code === entry.code && item.parameter === entry.parameter))
      actions.push(entry);
  };
  for (const gap of [...contradictions, ...questionGaps, ...missing])
    addAction({
      code: gap.actionCode,
      ...(gap.parameter === undefined ? {} : { parameter: gap.parameter }),
    });
  return {
    status,
    missing,
    contradictions,
    optional,
    openQuestions,
    requiresDeferredAcceptance,
    canConfirm,
    canPrepare,
    next,
    actions,
  };
}

/** Codes de blocage d'une proposition (hors acceptation différée, qui reste
 * une action explicite de confirmation). */
export function framingReadinessErrors(readiness: CreationReadiness): string[] {
  return [...readiness.contradictions, ...readiness.missing]
    .filter((gap) => gap.code !== "requirement.deferred_acceptance")
    .map((gap) => gap.legacyErrorCodes[0] ?? gap.code);
}
