import { randomUUID } from "node:crypto";
import { AiQuotaExceededError, ConflictError, ValidationError } from "@/application/errors";
import type {
  AiClient,
  AiCompletionInput,
  AiMessage,
  AiTokenUsageQuality,
  AiToolCall,
  AiToolCompletion,
  AiToolDefinition,
} from "@/application/ports/ai-client";
import type { AiClientFactory, AiTargetRef } from "@/application/ports/ai-client-factory";
import type { AiUsageRecorder } from "@/application/ports/ai-usage-recorder";
import type { ProjectAiAccountingRepository } from "@/application/ports/project-ai-accounting-repository";
import type { AiUsage } from "@/domain/entities/ai-usage";
import {
  normalizeProjectAiUsage,
  type ProjectAiAttemptSummary,
  type ProjectAiExecutionLimitsInput,
  type ProjectAiUsage,
  projectAiAttemptCaps,
  projectAiPhaseLimits,
  resolveProjectAiExecutionLimits,
} from "@/domain/project-ai-execution";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHASE = /^[A-Za-z0-9_.:-]{1,100}$/;
const REASON = /^[a-z0-9_.:-]{1,80}$/;

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value))
    throw new ValidationError(`Corrélation IA invalide (${field})`);
  return value;
}

export type ExecuteProjectAiAttemptInput = {
  /** Acteur serveur ; l'organisation de la cible doit correspondre. */
  actor: { id: string; organizationId: string };
  /** Session de composition (identifiant serveur, UUID). */
  sessionId: string;
  /** Phase métier, ex. project_creation.brief ; stockée dans usage/phase. */
  phase: string;
  /** Clé d'idempotence serveur de CETTE tentative précise. Absente => UUID neuf. */
  attemptKey?: string;
  /** Interne au serveur. Jamais dérivé du corps HTTP. */
  attemptScope?: "creation_run";
  routingUsage?: AiUsage;
  target?: AiTargetRef | null;
  system: string;
  messages: AiMessage[];
  maxTokens?: number;
  reasoning?: "auto" | "enabled" | "disabled";
  structured?: boolean;
  tools?: AiToolDefinition[];
  toolChoice?: "auto" | "none";
  signal?: AbortSignal;
  /** Surcharges configurables de limites session/phase. */
  limits?: ProjectAiExecutionLimitsInput;
};

export type ProjectAiFailureCode =
  | "timeout"
  | "aborted"
  | "invalid_response"
  | "provider_error"
  | "usage_missing"
  | "usage_unknown"
  | "accounting_failed"
  | "existing_uncertain";

export type ProjectAiExecutionResult =
  | {
      status: "completed";
      content: string;
      toolCalls?: AiToolCall[];
      finishReason?: string | null;
      attempt: ProjectAiAttemptSummary;
    }
  | {
      status: "failed";
      failure: Exclude<ProjectAiFailureCode, "accounting_failed" | "existing_uncertain">;
      reason: string;
      attempt: ProjectAiAttemptSummary;
    }
  | {
      status: "uncertain";
      failure: Extract<ProjectAiFailureCode, "accounting_failed" | "existing_uncertain">;
      reason: string;
      attempt: ProjectAiAttemptSummary;
    }
  | { status: "already_recorded"; attempt: ProjectAiAttemptSummary };

export type ProjectAiExecutionDependencies = {
  accounting: ProjectAiAccountingRepository;
  /** Recorder organisationnel natif, utilisé pour le contrôle de quota avant la tentative. */
  quotaRecorder: Pick<AiUsageRecorder, "assertCanCall">;
  /** Construit une factory IA avec le recorder de tentative (instrumentClient). */
  factoryFor: (recorder: AiUsageRecorder) => AiClientFactory;
  limits?: ProjectAiExecutionLimitsInput;
};

function failureOf(error: unknown): {
  failure: Exclude<ProjectAiFailureCode, "accounting_failed" | "existing_uncertain">;
  reason: string;
} {
  const value =
    error !== null && typeof error === "object"
      ? (error as { name?: unknown; status?: unknown; message?: unknown })
      : null;
  const name = typeof value?.name === "string" ? value.name : "";
  const message = typeof value?.message === "string" ? value.message : "";
  const status = typeof value?.status === "number" ? value.status : null;
  if (/Délai d'attente IA dépassé/.test(message)) return { failure: "timeout", reason: "timeout" };
  if (name === "AbortError" || /Requête IA annulée|aborted/i.test(message))
    return { failure: "aborted", reason: "aborted" };
  if (name === "SyntaxError") return { failure: "invalid_response", reason: "invalid_json" };
  if (/Réponse IA vide/.test(message))
    return { failure: "invalid_response", reason: "empty_response" };
  if (name === "ProviderHttpError")
    return {
      failure: "provider_error",
      reason: status === null ? "provider_error" : `http_${Math.trunc(status)}`,
    };
  if (/injoignable/i.test(message))
    return { failure: "provider_error", reason: "provider_unreachable" };
  return { failure: "provider_error", reason: "provider_error" };
}

function safeReason(reason: string): string {
  const trimmed = reason.trim().toLowerCase();
  return REASON.test(trimmed) ? trimmed : "provider_error";
}

function existingAttemptResult(attempt: ProjectAiAttemptSummary): ProjectAiExecutionResult {
  if (attempt.accountingState === "uncertain")
    return {
      status: "uncertain",
      failure: "existing_uncertain",
      reason: attempt.accountingReason ?? "attempt_unsettled",
      attempt,
    };
  return { status: "already_recorded", attempt };
}

function assertAttemptContext(
  attempt: ProjectAiAttemptSummary,
  expected: {
    organizationId: string;
    actorId: string;
    sessionId: string;
    phase: string;
    providerId: string | null;
    model: string;
    clusterId: string | null;
  },
): void {
  if (
    attempt.organizationId !== expected.organizationId ||
    attempt.actorId !== expected.actorId ||
    attempt.sessionId !== expected.sessionId ||
    attempt.phase !== expected.phase ||
    attempt.providerId !== expected.providerId ||
    attempt.model !== expected.model ||
    attempt.clusterId !== expected.clusterId
  )
    throw new ConflictError("Clé de tentative IA réutilisée dans un autre contexte");
}

/**
 * Exécute UNE tentative IA fournisseur pour la composition de projet.
 *
 * Contrat :
 * - corrélation serveur organisation/acteur/session/phase/tentative ;
 * - la tentative est inscrite durablement dans ai_usage_events avant l'appel
 *   (usage_quality='unknown', accounting_state='uncertain') ; un crash laisse
 *   donc une incertitude persistée, sans second registre ;
 * - singleAttempt=true : aucun retry HTTP interne ; une réémission explicite
 *   utilise une nouvelle attemptKey et donc un nouvel attempt_number ;
 * - même attemptKey : aucun nouvel appel IA, aucun nouveau débit ; une tentative
 *   déjà comptabilisée retourne already_recorded, une tentative incertaine
 *   retourne uncertain (réconciliation requise) ;
 * - l'usage mesuré/estimé est finalisé atomiquement avec budget/allocations ;
 *   timeout/JSON invalide/absence d'usage laissent quality=unknown, zéro débit ;
 * - aucun prompt, secret ou contenu utilisateur n'est écrit en télémétrie.
 */
export async function executeProjectAiAttempt(
  deps: ProjectAiExecutionDependencies,
  rawInput: ExecuteProjectAiAttemptInput,
): Promise<ProjectAiExecutionResult> {
  const organizationId = requireUuid(rawInput.actor?.organizationId, "organizationId");
  const actorId = requireUuid(rawInput.actor?.id, "actorId");
  const sessionId = requireUuid(rawInput.sessionId, "sessionId");
  const phase = rawInput.phase;
  if (typeof phase !== "string" || !PHASE.test(phase))
    throw new ValidationError("Phase IA invalide");
  if (rawInput.attemptScope === "creation_run" && rawInput.attemptKey === undefined)
    throw new ValidationError("Clé de tentative du cycle de création absente");
  const attemptId =
    rawInput.attemptKey === undefined
      ? randomUUID()
      : requireUuid(rawInput.attemptKey, "attemptKey");
  if (typeof rawInput.system !== "string" || !Array.isArray(rawInput.messages))
    throw new ValidationError("Requête IA invalide");
  if (rawInput.target !== undefined && rawInput.target !== null) {
    if (rawInput.target.organizationId !== organizationId)
      throw new ValidationError("Cible IA hors organisation");
  }
  const requestedMaxTokens = rawInput.maxTokens ?? 700;
  if (
    !Number.isInteger(requestedMaxTokens) ||
    requestedMaxTokens < 1 ||
    requestedMaxTokens > 100_000
  )
    throw new ValidationError("Plafond de tokens de sortie invalide");

  const limits = resolveProjectAiExecutionLimits(deps.limits, rawInput.limits);
  const phaseLimits = projectAiPhaseLimits(limits, phase);
  const captured: { usage: ProjectAiUsage | null } = { usage: null };
  const attemptRecorder: AiUsageRecorder = {
    async assertCanCall() {
      // Le quota organisationnel natif est vérifié juste avant beginAttempt,
      // avant toute création de tentative ou appel fournisseur.
    },
    async record(event) {
      const q = event.usageQuality;
      const usageQuality: AiTokenUsageQuality =
        q === "measured" || q === "estimated" || q === "unknown" ? q : "measured";
      captured.usage = normalizeProjectAiUsage({
        quality: usageQuality,
        promptTokens: event.promptTokens,
        completionTokens: event.completionTokens,
        totalTokens: event.totalTokens,
      });
    },
  };

  const factory = deps.factoryFor(attemptRecorder);
  const target = rawInput.target ?? null;
  const resolutionTarget: AiTargetRef = {
    organizationId,
    aiProviderId: target?.aiProviderId ?? null,
    aiModel: target?.aiModel ?? null,
    aiClusterId: target?.aiClusterId ?? null,
  };
  const resolved = factory.resolveForUsage
    ? await factory.resolveForUsage(resolutionTarget, rawInput.routingUsage ?? "assistant")
    : await factory.resolve(target);
  if (resolved.organizationId !== organizationId)
    throw new ValidationError("Résolution IA hors organisation");
  const clusterId = resolved.clusterId ?? null;
  const context = {
    organizationId,
    actorId,
    sessionId,
    phase,
    providerId: resolved.providerId,
    model: resolved.model,
    clusterId,
  };
  // Rejeu exact avant tout contrôle de quota : un rejeu reste sans appel et
  // sans débit même si le budget est désormais épuisé. Toute réutilisation de
  // la clé dans un autre contexte (acteur/session/phase/cible) est refusée.
  const replay = await deps.accounting.getAttempt(organizationId, attemptId);
  if (replay !== null) {
    assertAttemptContext(replay, context);
    return existingAttemptResult(replay);
  }
  await deps.quotaRecorder.assertCanCall({
    organizationId,
    providerId: resolved.providerId,
    providerLabel: resolved.providerLabel,
    model: resolved.model,
    clusterId,
  });
  const clientTarget: AiTargetRef | null =
    resolved.source === "legacy"
      ? null
      : {
          organizationId,
          aiProviderId: resolved.providerId,
          aiModel: resolved.model,
          aiClusterId: clusterId,
        };
  const client: AiClient = await factory.forTarget(clientTarget, phase);
  const begin = await deps.accounting.beginAttempt({
    organizationId,
    actorId,
    sessionId,
    phase,
    attemptId,
    providerId: resolved.providerId,
    providerLabel: resolved.providerLabel,
    model: resolved.model,
    clusterId,
    ...projectAiAttemptCaps(limits, phase, rawInput.attemptScope),
    maxSessionTokens: limits.session.maxTotalTokens,
    maxPhaseTokens: phaseLimits.maxTotalTokens,
    maxOutputTokens: phaseLimits.maxOutputTokens,
    requestedMaxTokens,
  });
  if (begin.kind === "limit_exceeded") {
    throw new AiQuotaExceededError(
      begin.scope === "session"
        ? `Limite IA de session atteinte (${begin.reason === "attempts" ? "tentatives" : "tokens"}).`
        : `Limite IA de phase atteinte (${begin.reason === "attempts" ? "tentatives" : "tokens"}).`,
    );
  }
  if (begin.kind === "existing") {
    assertAttemptContext(begin.attempt, context);
    return existingAttemptResult(begin.attempt);
  }

  let capturedFinishReason: string | null | undefined;
  const completionInput: AiCompletionInput = {
    system: rawInput.system,
    messages: rawInput.messages,
    maxTokens: begin.maxOutputTokens,
    structured: rawInput.structured === true,
    singleAttempt: true,
    usageOperation: phase,
    ...(rawInput.reasoning === undefined ? {} : { reasoning: rawInput.reasoning }),
    ...(rawInput.tools === undefined ? {} : { tools: rawInput.tools }),
    ...(rawInput.toolChoice === undefined ? {} : { toolChoice: rawInput.toolChoice }),
    ...(rawInput.signal === undefined ? {} : { signal: rawInput.signal }),
    onFinishReason: (reason) => {
      capturedFinishReason = reason;
    },
  };

  let output: { content: string; toolCalls?: AiToolCall[]; finishReason?: string | null } | null =
    null;
  let failure: ReturnType<typeof failureOf> | null = null;
  try {
    if (
      rawInput.tools !== undefined &&
      rawInput.tools.length > 0 &&
      client.completeWithTools !== undefined
    ) {
      const result: AiToolCompletion = await client.completeWithTools(completionInput);
      output = {
        content: result.content,
        toolCalls: result.toolCalls,
        finishReason: result.finishReason,
      };
    } else {
      const content = await client.complete(completionInput);
      output = {
        content,
        ...(capturedFinishReason === undefined ? {} : { finishReason: capturedFinishReason }),
      };
    }
  } catch (error) {
    failure = failureOf(error);
  }

  const capturedUsage = captured.usage;
  if (capturedUsage !== null && capturedUsage.quality !== "unknown") {
    try {
      const attempt = await deps.accounting.finalizeAttempt({
        organizationId,
        attemptId,
        usage: capturedUsage,
        reason: failure === null ? null : safeReason(failure.reason),
      });
      if (failure !== null)
        return {
          status: "failed",
          failure: failure.failure,
          reason: safeReason(failure.reason),
          attempt,
        };
      return {
        status: "completed",
        content: output?.content ?? "",
        ...(output?.toolCalls === undefined ? {} : { toolCalls: output.toolCalls }),
        ...(output?.finishReason === undefined ? {} : { finishReason: output.finishReason }),
        attempt,
      };
    } catch {
      return {
        status: "uncertain",
        failure: "accounting_failed",
        reason: "accounting_failed",
        attempt: begin.attempt,
      };
    }
  }

  const finalFailure =
    failure ??
    (output !== null
      ? { failure: "usage_missing" as const, reason: "usage_missing" }
      : { failure: "provider_error" as const, reason: "provider_error" });
  try {
    const attempt = await deps.accounting.finalizeAttempt({
      organizationId,
      attemptId,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, quality: "unknown" },
      reason: safeReason(finalFailure.reason),
    });
    if (output !== null && failure === null)
      return {
        status: "failed",
        failure: "usage_missing",
        reason: "usage_missing",
        attempt,
      };
    return {
      status: "failed",
      failure: finalFailure.failure,
      reason: safeReason(finalFailure.reason),
      attempt,
    };
  } catch {
    return {
      status: "uncertain",
      failure: "accounting_failed",
      reason: "accounting_failed",
      attempt: begin.attempt,
    };
  }
}

export type ReconcileProjectAiAttemptInput = {
  organizationId: string;
  attemptId: string;
  usage: ProjectAiUsage;
  reason?: string | null;
};

/** Réconciliation idempotente d'une tentative (aucun nouvel appel IA). */
export async function reconcileProjectAiAttempt(
  deps: { accounting: Pick<ProjectAiAccountingRepository, "reconcileAttempt"> },
  rawInput: ReconcileProjectAiAttemptInput,
): Promise<ProjectAiAttemptSummary> {
  const organizationId = requireUuid(rawInput.organizationId, "organizationId");
  const attemptId = requireUuid(rawInput.attemptId, "attemptId");
  const usage = normalizeProjectAiUsage(rawInput.usage);
  return deps.accounting.reconcileAttempt({
    organizationId,
    attemptId,
    usage,
    reason: rawInput.reason ?? null,
  });
}

export async function listUncertainProjectAiAttempts(
  deps: { accounting: Pick<ProjectAiAccountingRepository, "listUncertainAttempts"> },
  organizationId: string,
  sessionId?: string | null,
): Promise<ProjectAiAttemptSummary[]> {
  return deps.accounting.listUncertainAttempts(
    requireUuid(organizationId, "organizationId"),
    sessionId === undefined || sessionId === null ? null : requireUuid(sessionId, "sessionId"),
  );
}
