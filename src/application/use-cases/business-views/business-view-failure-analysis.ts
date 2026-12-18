import type { AiClient } from "@/application/ports/ai-client";
import type { BusinessViewAttemptLog } from "./generate-business-view";

export type BusinessViewFailureAnalysis = {
  summary: string;
  rootCauses: { category: string; cause: string; evidenceAttempts: number[] }[];
  attemptedFixes: string[];
  remainingBlockers: string[];
  mustDoOnRetry: string[];
  mustNotDoOnRetry: string[];
  retryable: boolean;
  confidence: number;
};
export type BusinessViewRetryGuidance = {
  rootCauses: string[];
  mustDo: string[];
  mustNotDo: string[];
};

export function deterministicFailureAnalysis(
  attempts: readonly BusinessViewAttemptLog[],
): BusinessViewFailureAnalysis {
  const byCategory = new Map<string, { cause: string; attempts: number[] }>();
  for (const log of attempts) {
    const first = log.errors[0];
    const category = log.diagnosis?.category ?? "unknown";
    const cause = log.diagnosis?.rootCause ?? first?.message ?? "Erreur inconnue";
    const entry = byCategory.get(category);
    if (entry === undefined) byCategory.set(category, { cause, attempts: [log.attempt] });
    else {
      entry.attempts.push(log.attempt);
      if (!entry.cause.includes(cause)) entry.cause += ` · ${cause}`;
    }
  }
  const rootCauses = [...byCategory.entries()].map(([category, value]) => ({
    category,
    cause: value.cause,
    evidenceAttempts: value.attempts,
  }));
  const compiler = [...byCategory.keys()].includes("compiler");
  const mustDo = [
    ...new Set(attempts.flatMap((log) => log.diagnosis?.repairInstruction.mustDo ?? [])),
  ].slice(0, 12);
  const mustNotDo = [
    ...new Set(attempts.flatMap((log) => log.diagnosis?.repairInstruction.mustNotDo ?? [])),
  ].slice(0, 12);
  return {
    summary: compiler
      ? "Le SQL généré par le compilateur est invalide : corriger le compilateur avant de réessayer."
      : `La génération a échoué après ${attempts.length} tentative(s).`,
    rootCauses,
    attemptedFixes: attempts.map((log) => `Tentative ${log.attempt}`),
    remainingBlockers: rootCauses.map((entry) => entry.cause),
    mustDoOnRetry: mustDo.length
      ? mustDo
      : ["Corriger les erreurs listées sans modifier les composants valides."],
    mustNotDoOnRetry: mustNotDo.length
      ? mustNotDo
      : ["Ne pas modifier les composants valides.", "Ne pas produire de SQL."],
    retryable: !compiler,
    confidence: 0.7,
  };
}

export function failureAnalysisPrompt(
  question: string,
  attempts: readonly BusinessViewAttemptLog[],
): string {
  return JSON.stringify({
    task: "Analyser toutes les tentatives d’échec d’une vue métier et produire un plan de réessai.",
    question,
    attempts: attempts.map((log) => ({
      attempt: log.attempt,
      errors: log.errors,
      diagnosis: log.diagnosis,
    })),
    output:
      '{"summary":"...","rootCauses":[{"category":"...","cause":"...","evidenceAttempts":[1],"retryable":true}],"attemptedFixes":["..."],"remainingBlockers":["..."],"mustDoOnRetry":["..."],"mustNotDoOnRetry":["..."],"retryable":true,"confidence":0.8}',
    rules:
      "Ne rien inventer : utiliser uniquement les erreurs fournies. Expliquer clairement ce que l’IA doit faire et éviter.",
  });
}

export async function analyzeBusinessViewFailure(
  ai: AiClient,
  question: string,
  attempts: readonly BusinessViewAttemptLog[],
): Promise<BusinessViewFailureAnalysis> {
  const fallback = deterministicFailureAnalysis(attempts);
  try {
    const raw = await ai.complete({
      system: "Tu analyses des échecs de génération de plans DSL. Réponds en JSON strict.",
      messages: [{ role: "user", content: failureAnalysisPrompt(question, attempts) }],
      structured: true,
      reasoning: "disabled",
      maxTokens: 1500,
      singleAttempt: true,
      usageOperation: "business_view_failure_analysis",
    });
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    const value = parsed as Record<string, unknown>;
    if (typeof value.summary !== "string" || !Array.isArray(value.rootCauses)) return fallback;
    return {
      summary: value.summary,
      rootCauses: value.rootCauses as BusinessViewFailureAnalysis["rootCauses"],
      attemptedFixes: Array.isArray(value.attemptedFixes)
        ? (value.attemptedFixes as string[])
        : fallback.attemptedFixes,
      remainingBlockers: Array.isArray(value.remainingBlockers)
        ? (value.remainingBlockers as string[])
        : fallback.remainingBlockers,
      mustDoOnRetry: Array.isArray(value.mustDoOnRetry)
        ? (value.mustDoOnRetry as string[])
        : fallback.mustDoOnRetry,
      mustNotDoOnRetry: Array.isArray(value.mustNotDoOnRetry)
        ? (value.mustNotDoOnRetry as string[])
        : fallback.mustNotDoOnRetry,
      retryable: value.retryable === true && fallback.retryable,
      confidence: typeof value.confidence === "number" ? value.confidence : fallback.confidence,
    };
  } catch {
    return fallback;
  }
}
