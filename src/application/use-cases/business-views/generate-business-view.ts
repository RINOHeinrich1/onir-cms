import type { AiClient } from "@/application/ports/ai-client";
import type {
  BusinessViewExecutionOutcome,
  BusinessViewExecutor,
} from "@/application/ports/business-view-executor";
import type { BusinessViewCatalog, BusinessViewError } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import {
  type ValidatedBusinessViewPlan,
  validateBusinessViewResponse,
} from "@/domain/business-views/validation";
import {
  type CompiledBusinessView,
  compileBusinessViewPlan,
} from "@/infrastructure/db/business-views/compile-business-view";
import {
  BUSINESS_VIEW_SYSTEM,
  buildBusinessViewExplanationPrompt,
  buildBusinessViewPrompt,
} from "./business-view-prompt";

export type BusinessViewExplanation = {
  planSummary: string;
  modelsUsed: { modelId: string; label?: string; version?: number }[];
  columnsUsed: { field: string; label?: string; role?: string }[];
  selectionCriteria: string[];
  testPerformed: {
    data: Record<string, unknown>;
    executed: boolean;
    rowCount: number;
    emptyResult: boolean;
  };
  answersQuestion: boolean;
  confirmation: string;
  whyItAnswers: string;
  assumptions: string[];
  limitations: string[];
};
export type GenerateBusinessViewInput = {
  organizationId: string;
  question: string;
  catalog: BusinessViewCatalog;
  maxRepairs?: number;
  maxRows?: number;
  traceId?: string;
  signal?: AbortSignal;
};
export type GenerateBusinessViewDependencies = { ai: AiClient; executor: BusinessViewExecutor };
export type GenerateBusinessViewResult =
  | {
      ok: true;
      kind: "plan";
      plan: ValidatedBusinessViewPlan;
      compiled: CompiledBusinessView;
      execution: Extract<BusinessViewExecutionOutcome, { status: "ok" | "empty" }>;
      explanation: BusinessViewExplanation;
      attempts: number;
    }
  | { ok: true; kind: "clarification" | "impossible"; response: unknown; attempts: number }
  | { ok: false; kind: "error"; errors: readonly BusinessViewError[]; attempts: number };

function parseObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
function parseExplanation(raw: string): BusinessViewExplanation | null {
  const v = parseObject(raw);
  if (
    v === null ||
    typeof v.planSummary !== "string" ||
    typeof v.answersQuestion !== "boolean" ||
    typeof v.confirmation !== "string" ||
    typeof v.whyItAnswers !== "string"
  )
    return null;
  if (
    !Array.isArray(v.modelsUsed) ||
    !Array.isArray(v.columnsUsed) ||
    !Array.isArray(v.selectionCriteria)
  )
    return null;
  const test = v.testPerformed;
  if (test === null || typeof test !== "object" || Array.isArray(test)) return null;
  const t = test as Record<string, unknown>;
  return {
    planSummary: v.planSummary,
    modelsUsed: v.modelsUsed as BusinessViewExplanation["modelsUsed"],
    columnsUsed: v.columnsUsed as BusinessViewExplanation["columnsUsed"],
    selectionCriteria: v.selectionCriteria as string[],
    testPerformed: {
      data: (t.data ?? {}) as Record<string, unknown>,
      executed: t.executed === true,
      rowCount: typeof t.rowCount === "number" ? t.rowCount : 0,
      emptyResult: t.emptyResult === true,
    },
    answersQuestion: v.answersQuestion,
    confirmation: v.confirmation,
    whyItAnswers: v.whyItAnswers,
    assumptions: Array.isArray(v.assumptions) ? (v.assumptions as string[]) : [],
    limitations: Array.isArray(v.limitations) ? (v.limitations as string[]) : [],
  };
}

export async function generateBusinessView(
  deps: GenerateBusinessViewDependencies,
  input: GenerateBusinessViewInput,
): Promise<GenerateBusinessViewResult> {
  const maxRepairs = Math.max(0, Math.min(input.maxRepairs ?? 2, 2));
  let attempts = 0;
  let repair: { previousPlan: string; errors: readonly unknown[] } | undefined;
  let errors: BusinessViewError[] = [];
  while (attempts <= maxRepairs) {
    attempts++;
    const raw = await deps.ai.complete({
      system: BUSINESS_VIEW_SYSTEM,
      messages: [
        { role: "user", content: buildBusinessViewPrompt(input.catalog, input.question, repair) },
      ],
      structured: true,
      reasoning: "disabled",
      maxTokens: 4000,
      singleAttempt: true,
      usageOperation: "business_view_plan",
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    const response = validateBusinessViewResponse(raw, input.catalog);
    if (response.ok && "response" in response) {
      return { ok: true, kind: response.kind, response: response.response, attempts };
    }
    if (!response.ok || !("value" in response)) {
      errors = [...response.errors];
      repair = { previousPlan: raw.slice(0, 24000), errors };
      continue;
    }
    const validated: ValidatedBusinessViewPlan = response.value;
    const compiled = compileBusinessViewPlan({
      plan: validated as BusinessViewPlan,
      catalog: input.catalog,
      organizationId: input.organizationId,
      parameterValues: validated.testVariables,
    });
    if (!compiled.ok) {
      errors = [...compiled.errors];
      repair = { previousPlan: raw.slice(0, 24000), errors: compiled.errors };
      continue;
    }
    const execution = await deps.executor.execute({
      organizationId: input.organizationId,
      sql: compiled.value.sql,
      compiled: compiled.value,
      parameters: validated.testVariables,
      maxRows: input.maxRows ?? Math.min(100, input.catalog.maxLimit),
      ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
    });
    if (execution.status === "error") {
      errors = [
        {
          code: "COMPILATION_FAILED",
          path: "$execution",
          message: `${execution.code}: ${execution.message}`,
        },
      ];
      repair = { previousPlan: raw.slice(0, 24000), errors };
      continue;
    }
    const explanationRaw = await deps.ai.complete({
      system: BUSINESS_VIEW_SYSTEM,
      messages: [
        {
          role: "user",
          content: buildBusinessViewExplanationPrompt(
            input.question,
            validated.plan,
            validated.testVariables,
            {
              status: execution.status,
              rowCount: execution.rowCount,
              emptyResult: execution.emptyResult,
              columns: execution.columns,
              sampleRows: execution.rows.slice(0, 3),
            },
          ),
        },
      ],
      structured: true,
      reasoning: "disabled",
      maxTokens: 2000,
      singleAttempt: true,
      usageOperation: "business_view_explanation",
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    const explanation = parseExplanation(explanationRaw);
    if (explanation === null) {
      errors = [
        { code: "COMPILATION_FAILED", path: "$explanation", message: "Explication IA invalide" },
      ];
      repair = { previousPlan: raw.slice(0, 24000), errors };
      continue;
    }
    if (!explanation.answersQuestion) {
      errors = [
        {
          code: "COMPILATION_FAILED",
          path: "$confirmation",
          message: explanation.confirmation || "Le calcul ne répond pas à la question.",
        },
      ];
      repair = { previousPlan: raw.slice(0, 24000), errors };
      continue;
    }
    return {
      ok: true,
      kind: "plan",
      plan: validated,
      compiled: compiled.value,
      execution,
      explanation,
      attempts,
    };
  }
  return { ok: false, kind: "error", errors, attempts };
}
