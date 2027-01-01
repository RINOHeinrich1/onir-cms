import {
  type ProjectAiExecutionLimits,
  type ProjectAiExecutionLimitsInput,
  projectAiPhaseLimits,
  resolveProjectAiExecutionLimits,
} from "@/domain/project-ai-execution";

export type ProjectSpecRetryVerdict =
  | "accept"
  | "repair_component"
  | "needs_user"
  | "stop_no_progress"
  | "stop_budget"
  | "stop_truncated"
  | "uncertain";

export type ProjectSpecRetryDecision = Readonly<{
  verdict: ProjectSpecRetryVerdict;
  automaticRetry: boolean;
  nextAction:
    | "none"
    | "repair_component"
    | "regenerate_compact"
    | "user_choice"
    | "review_usage"
    | "review_truncation";
  reason: string;
}>;

export type ProjectSpecRetryInput = Readonly<{
  providerFinishReason?: string | null;
  jsonValid: boolean;
  rootCauseFingerprint?: string | null;
  previousRootCauseFingerprint?: string | null;
  target?: string | null;
  stage?: string;
  progress?: boolean;
  remainingAttempts: number;
  quotaExceeded?: boolean;
  permissionDenied?: boolean;
  revisionStale?: boolean;
  selectionMissing?: boolean;
  debitUncertain?: boolean;
  candidateExists?: boolean;
  atTokenCap?: boolean;
  needsConfirmation?: boolean;
}>;

const LENGTH_REASONS = new Set([
  "length",
  "max_tokens",
  "max_output_tokens",
  "max_completion_tokens",
]);

/** Décision pure commune à la boucle, à la restitution et au journal. */
export function decideProjectSpecRetry(input: ProjectSpecRetryInput): ProjectSpecRetryDecision {
  if (input.debitUncertain)
    return {
      verdict: "uncertain",
      automaticRetry: false,
      nextAction: "review_usage",
      reason: "debit_uncertain",
    };
  if (input.quotaExceeded)
    return {
      verdict: "stop_budget",
      automaticRetry: false,
      nextAction: "none",
      reason: "quota_or_budget_exhausted",
    };
  if (
    input.permissionDenied ||
    input.revisionStale ||
    input.selectionMissing ||
    input.needsConfirmation
  )
    return {
      verdict: "needs_user",
      automaticRetry: false,
      nextAction: "user_choice",
      reason: input.revisionStale
        ? "revision_stale"
        : input.selectionMissing
          ? "selection_missing"
          : input.permissionDenied
            ? "permission_denied"
            : "user_confirmation_required",
    };
  const finish = (input.providerFinishReason ?? "").trim().toLowerCase();
  if (finish !== "" && LENGTH_REASONS.has(finish))
    return {
      verdict: "stop_truncated",
      automaticRetry: false,
      nextAction: input.candidateExists ? "none" : "regenerate_compact",
      reason: `provider_finish_${finish}`,
    };
  if (input.jsonValid) {
    if (
      input.rootCauseFingerprint === undefined ||
      input.rootCauseFingerprint === null ||
      input.rootCauseFingerprint === ""
    )
      return { verdict: "accept", automaticRetry: false, nextAction: "none", reason: "valid" };
    if (input.remainingAttempts <= 0)
      return {
        verdict: "stop_budget",
        automaticRetry: false,
        nextAction: "none",
        reason: "attempts_exhausted",
      };
    const sameCause =
      input.previousRootCauseFingerprint !== undefined &&
      input.previousRootCauseFingerprint !== null &&
      input.previousRootCauseFingerprint === input.rootCauseFingerprint;
    if ((sameCause && input.progress === false) || (sameCause && input.target === null))
      return {
        verdict: "stop_no_progress",
        automaticRetry: false,
        nextAction: input.candidateExists ? "none" : "regenerate_compact",
        reason: "identical_root_cause_after_correction",
      };
    if (input.target === undefined || input.target === null)
      return {
        verdict: "repair_component",
        automaticRetry: true,
        nextAction: "none",
        reason: "non_localizable_cause",
      };
    return {
      verdict: "repair_component",
      automaticRetry: true,
      nextAction: "repair_component",
      reason: "localizable_cause",
    };
  }
  if (input.atTokenCap)
    return {
      verdict: "uncertain",
      automaticRetry: false,
      nextAction: input.candidateExists ? "none" : "regenerate_compact",
      reason: "possible_truncation_no_finish_reason",
    };
  if (input.remainingAttempts <= 0)
    return {
      verdict: "stop_budget",
      automaticRetry: false,
      nextAction: input.candidateExists ? "none" : "regenerate_compact",
      reason: "attempts_exhausted",
    };
  if (
    input.previousRootCauseFingerprint !== undefined &&
    input.previousRootCauseFingerprint !== null &&
    input.previousRootCauseFingerprint === (input.rootCauseFingerprint ?? null) &&
    input.progress === false
  )
    return {
      verdict: "stop_no_progress",
      automaticRetry: false,
      nextAction: input.candidateExists ? "none" : "regenerate_compact",
      reason: "identical_invalid_output",
    };
  return {
    verdict: "repair_component",
    automaticRetry: true,
    nextAction: "none",
    reason: "invalid_json",
  };
}

export type CompositionAttemptBudget = Readonly<{
  requested: number;
  maxAttempts: number;
  phaseMaxAttempts: number;
  maxOutputTokens: number;
  limits: ProjectAiExecutionLimits;
  outputTokensExplicitlyCapped: boolean;
}>;

/** Calcule côté serveur le budget de la composition à partir de la demande et
 * des limites D1 existantes. La valeur demandée (3/5/8) reste un maximum ;
 * on n'annonce jamais plus d'appels que le solde de phase configuré. Le plafond
 * de sortie historique de composition (12 000) reste le défaut s'il n'existe
 * aucun plafond spécifique plus faible. */
export function resolveCompositionAttemptBudget(input: {
  requested: number;
  limits?: ProjectAiExecutionLimitsInput | ProjectAiExecutionLimits;
}): CompositionAttemptBudget {
  const requested = Number.isInteger(input.requested) && input.requested >= 1 ? input.requested : 3;
  const explicitPhase = input.limits?.phases?.["project_creation.spec"];
  const explicitDefault = input.limits?.defaultPhase;
  const explicitOutput =
    explicitPhase?.maxOutputTokens ?? explicitDefault?.maxOutputTokens ?? undefined;
  const maxOutputTokens = explicitOutput ?? 12_000;
  const limits = resolveProjectAiExecutionLimits(input.limits, {
    phases: { "project_creation.spec": { maxOutputTokens } },
  });
  const phase = projectAiPhaseLimits(limits, "project_creation.spec");
  const maxAttempts = Math.max(0, Math.min(requested, phase.maxAttempts));
  return {
    requested,
    maxAttempts,
    phaseMaxAttempts: phase.maxAttempts,
    maxOutputTokens,
    limits,
    outputTokensExplicitlyCapped: explicitOutput !== undefined,
  };
}
