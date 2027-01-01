import { normalizeTokenCount } from "@/domain/entities/organization-ai-quota";

export type ProjectAiUsageQuality = "measured" | "estimated" | "unknown";
export type ProjectAiAccountingState = "uncertain" | "recorded" | "reconciled";

export type ProjectAiUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  quality: ProjectAiUsageQuality;
};

export type ProjectAiAttemptSummary = {
  attemptId: string;
  attemptNumber: number;
  organizationId: string;
  actorId: string;
  sessionId: string;
  phase: string;
  providerId: string | null;
  providerLabel: string;
  model: string;
  clusterId: string | null;
  usage: ProjectAiUsage;
  accountingState: ProjectAiAccountingState;
  accountingReason: string | null;
  accountingPeriodStartedAt: string | null;
  createdAt: string;
  finalizedAt: string | null;
  reconciledAt: string | null;
};

export type ProjectAiSessionLimits = {
  maxAttempts: number;
  maxTotalTokens: number | null;
};

export type ProjectAiPhaseLimits = {
  maxAttempts: number;
  maxTotalTokens: number | null;
  maxOutputTokens: number;
};

export type ProjectAiExecutionLimits = {
  session: ProjectAiSessionLimits;
  defaultPhase: ProjectAiPhaseLimits;
  phases: Record<string, Partial<ProjectAiPhaseLimits>>;
};

export type ProjectAiExecutionLimitsInput = {
  session?: Partial<ProjectAiSessionLimits>;
  defaultPhase?: Partial<ProjectAiPhaseLimits>;
  phases?: Record<string, Partial<ProjectAiPhaseLimits>>;
};

export const DEFAULT_PROJECT_AI_EXECUTION_LIMITS: ProjectAiExecutionLimits = {
  session: { maxAttempts: 12, maxTotalTokens: null },
  defaultPhase: { maxAttempts: 4, maxTotalTokens: null, maxOutputTokens: 4_000 },
  phases: {},
};

function boundedInteger(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`Limite IA invalide (${name})`);
  return value;
}

function boundedTokens(value: number | null, name: string): number | null {
  if (value === null) return null;
  return boundedInteger(value, name, 0, Number.MAX_SAFE_INTEGER);
}

function mergePhase(
  base: ProjectAiPhaseLimits,
  override: Partial<ProjectAiPhaseLimits> | undefined,
): ProjectAiPhaseLimits {
  return {
    maxAttempts: boundedInteger(
      override?.maxAttempts ?? base.maxAttempts,
      "maxAttempts",
      0,
      10_000,
    ),
    maxTotalTokens: boundedTokens(
      override?.maxTotalTokens === undefined ? base.maxTotalTokens : override.maxTotalTokens,
      "maxTotalTokens",
    ),
    maxOutputTokens: boundedInteger(
      override?.maxOutputTokens ?? base.maxOutputTokens,
      "maxOutputTokens",
      1,
      100_000,
    ),
  };
}

/** Fusionne des limites configurables par session et par phase ; les phases
 * inconnues héritent des limites par défaut surchargeables explicitement. */
export function resolveProjectAiExecutionLimits(
  ...sources: (ProjectAiExecutionLimitsInput | ProjectAiExecutionLimits | undefined)[]
): ProjectAiExecutionLimits {
  let session = { ...DEFAULT_PROJECT_AI_EXECUTION_LIMITS.session };
  let defaultPhase = { ...DEFAULT_PROJECT_AI_EXECUTION_LIMITS.defaultPhase };
  const phases: Record<string, Partial<ProjectAiPhaseLimits>> = {};
  for (const source of sources) {
    if (source === undefined) continue;
    if (source.session !== undefined) {
      session = {
        maxAttempts: boundedInteger(
          source.session.maxAttempts ?? session.maxAttempts,
          "session.maxAttempts",
          0,
          10_000,
        ),
        maxTotalTokens: boundedTokens(
          source.session.maxTotalTokens === undefined
            ? session.maxTotalTokens
            : source.session.maxTotalTokens,
          "session.maxTotalTokens",
        ),
      };
    }
    if (source.defaultPhase !== undefined)
      defaultPhase = mergePhase(defaultPhase, source.defaultPhase);
    if ("phases" in source && source.phases !== undefined) {
      for (const [phase, override] of Object.entries(source.phases)) {
        if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(phase)) throw new Error("Nom de phase IA invalide");
        phases[phase] = { ...(phases[phase] ?? {}), ...(override ?? {}) };
      }
    }
  }
  return { session, defaultPhase, phases };
}

export function projectAiPhaseLimits(
  limits: ProjectAiExecutionLimits,
  phase: string,
): ProjectAiPhaseLimits {
  return mergePhase(limits.defaultPhase, limits.phases[phase]);
}

/** ADR-0203/0204. Seules les boucles serveur de création possèdent leur
 * propre budget par cycle. Tous les autres appels gardent les bornes D1. */
export function projectAiAttemptCaps(
  limits: ProjectAiExecutionLimits,
  phase: string,
  scope?: "creation_run",
) {
  if (
    scope === "creation_run" &&
    (phase === "project_creation.brief" ||
      phase === "project_creation.answer" ||
      phase === "project_creation.spec")
  ) {
    return { maxAttemptsPerSession: null, maxAttemptsPerPhase: null };
  }
  return {
    maxAttemptsPerSession: limits.session.maxAttempts,
    maxAttemptsPerPhase: projectAiPhaseLimits(limits, phase).maxAttempts,
  };
}

export function normalizeProjectAiUsage(input: {
  quality?: ProjectAiUsageQuality;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}): ProjectAiUsage {
  const quality: ProjectAiUsageQuality =
    input.quality === "measured" || input.quality === "estimated" ? input.quality : "unknown";
  if (quality === "unknown")
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0, quality };
  return {
    promptTokens: normalizeTokenCount(input.promptTokens),
    completionTokens: normalizeTokenCount(input.completionTokens),
    totalTokens: normalizeTokenCount(input.totalTokens),
    quality,
  };
}

/** Code court expurgé uniquement ; jamais de texte libre, prompt ou secret. */
export function sanitizeProjectAiAccountingReason(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "") return null;
  if (/^[a-z0-9_.:-]{1,80}$/.test(trimmed)) return trimmed;
  return "redacted";
}
