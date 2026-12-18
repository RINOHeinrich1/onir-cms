import type { AiClient } from "@/application/ports/ai-client";
import type {
  BusinessViewExecutionOutcome,
  BusinessViewExecutor,
} from "@/application/ports/business-view-executor";
import type { BusinessViewCatalog, BusinessViewError } from "@/domain/business-views/catalog";
import { BUSINESS_VIEW_PLAN_JSON_SCHEMA, type BusinessViewPlan } from "@/domain/business-views/dsl";
import { normalizeBusinessViewEnvelope } from "@/domain/business-views/normalize-envelope";
import {
  type ValidatedBusinessViewPlan,
  validateBusinessViewResponse,
} from "@/domain/business-views/validation";
import type { VisualizationSpec } from "@/domain/business-views/visualization";
import {
  type CompiledBusinessView,
  compileBusinessViewPlan,
} from "@/infrastructure/db/business-views/compile-business-view";
import { type BusinessViewDiagnosis, diagnoseBusinessViewErrors } from "./business-view-diagnosis";
import {
  analyzeBusinessViewFailure,
  type BusinessViewFailureAnalysis,
  type BusinessViewRetryGuidance,
  deterministicFailureAnalysis,
} from "./business-view-failure-analysis";
import {
  BUSINESS_VIEW_SYSTEM,
  buildBusinessViewExplanationPrompt,
  buildBusinessViewPrompt,
} from "./business-view-prompt";
import { chooseBusinessViewVisualization } from "./choose-business-view-visualization";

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
export type BusinessViewTraceEvent = {
  seq: number;
  attempt: number;
  stage: string;
  status: "running" | "ok" | "warning" | "error";
  message: string;
  durationMs: number;
  errors?: readonly BusinessViewError[];
  diagnosis?: BusinessViewDiagnosis;
  sql?: string;
  sqlHash?: string;
};
export type BusinessViewAttemptLog = {
  attempt: number;
  planRaw: string | null;
  errors: readonly BusinessViewError[];
  diagnosis?: BusinessViewDiagnosis;
  durationMs: number;
};
export type GenerateBusinessViewInput = {
  organizationId: string;
  question: string;
  catalog: BusinessViewCatalog;
  maxRepairs?: number;
  maxAttempts?: number;
  retryGuidance?: BusinessViewRetryGuidance;
  maxRows?: number;
  traceId?: string;
  signal?: AbortSignal;
};
export type GenerateBusinessViewDependencies = {
  ai: AiClient;
  executor: BusinessViewExecutor;
  onEvent?: (event: BusinessViewTraceEvent) => void | Promise<void>;
};
type CommonResult = {
  attempts: number;
  trace: readonly BusinessViewTraceEvent[];
  attemptLogs: readonly BusinessViewAttemptLog[];
};
export type GenerateBusinessViewResult =
  | ({
      ok: true;
      kind: "plan";
      plan: ValidatedBusinessViewPlan;
      compiled: CompiledBusinessView;
      execution: Extract<BusinessViewExecutionOutcome, { status: "ok" | "empty" }>;
      explanation: BusinessViewExplanation;
      visualization: VisualizationSpec;
    } & CommonResult)
  | ({ ok: true; kind: "clarification" | "impossible"; response: unknown } & CommonResult)
  | ({
      ok: false;
      kind: "error";
      errors: readonly BusinessViewError[];
      failureAnalysis?: BusinessViewFailureAnalysis;
      retryable?: boolean;
    } & CommonResult);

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

function lockedSectionsFromRaw(
  raw: string,
  errors: readonly BusinessViewError[],
): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const plan = (parsed as { plan?: unknown }).plan;
    if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return {};
    const failing = new Set<string>();
    for (const error of errors) {
      const match = /^plan\.([A-Za-z]+)/.exec(error.path);
      if (match?.[1] !== undefined) failing.add(match[1]);
    }
    const locked: Record<string, string> = {};
    const sections = [
      "source",
      "joins",
      "select",
      "where",
      "groupBy",
      "metrics",
      "having",
      "orderBy",
      "limit",
      "parameters",
    ];
    for (const section of sections) {
      if (failing.has(section)) continue;
      const value = (plan as Record<string, unknown>)[section];
      if (value !== undefined) locked[section] = JSON.stringify(value);
    }
    return locked;
  } catch {
    return {};
  }
}

function verifyLockedSections(
  validated: ValidatedBusinessViewPlan,
  locked: Record<string, string> | undefined,
): { section: string; expected: string; received: string } | null {
  if (locked === undefined) return null;
  const body = validated.plan as unknown as Record<string, unknown>;
  for (const [section, expected] of Object.entries(locked)) {
    const actual = body[section];
    if (JSON.stringify(actual) !== expected) {
      return { section, expected, received: JSON.stringify(actual) };
    }
  }
  return null;
}

export async function generateBusinessView(
  deps: GenerateBusinessViewDependencies,
  input: GenerateBusinessViewInput,
): Promise<GenerateBusinessViewResult> {
  const maxRepairs = Math.max(
    0,
    Math.min(
      input.maxRepairs ??
        (input.maxAttempts === undefined ? 2 : Math.max(0, input.maxAttempts - 1)),
      7,
    ),
  );
  const trace: BusinessViewTraceEvent[] = [];
  const attemptLogs: BusinessViewAttemptLog[] = [];
  let seq = 0;
  const emit = async (event: Omit<BusinessViewTraceEvent, "seq">): Promise<void> => {
    const full: BusinessViewTraceEvent = { ...event, seq: ++seq };
    trace.push(full);
    if (deps.onEvent !== undefined) await deps.onEvent(full);
  };
  await emit({
    attempt: 0,
    stage: "scope.resolved",
    status: "ok",
    message: "Périmètre et catalogue prêts",
    durationMs: 0,
  });
  let attempts = 0;
  let repair:
    | {
        previousPlan: string;
        errors: readonly unknown[];
        diagnosis?: BusinessViewDiagnosis;
        lockedSections?: Record<string, string>;
      }
    | undefined;
  let errors: BusinessViewError[] = [];
  while (attempts <= maxRepairs) {
    attempts++;
    const started = performance.now();
    await emit({
      attempt: attempts,
      stage: "ai.plan.started",
      status: "running",
      message: "Génération du plan par l’IA",
      durationMs: 0,
    });
    const planPrompt = buildBusinessViewPrompt(
      input.catalog,
      input.question,
      repair,
      input.retryGuidance,
    );
    const planInput = {
      system: BUSINESS_VIEW_SYSTEM,
      messages: [{ role: "user" as const, content: planPrompt }],
      structured: true,
      reasoning: "disabled" as const,
      maxTokens: 4000,
      singleAttempt: true,
      usageOperation: "business_view_plan",
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    };
    let raw = "";
    try {
      if (deps.ai.completeWithTools !== undefined) {
        try {
          const toolResult = await deps.ai.completeWithTools({
            ...planInput,
            tools: [
              {
                name: "submit_business_view_plan",
                description: "Soumettre un plan DSL v1 strict pour une vue métier.",
                parameters: BUSINESS_VIEW_PLAN_JSON_SCHEMA as unknown as Record<string, unknown>,
              },
            ],
            toolChoice: "auto",
          });
          const call = toolResult.toolCalls.find(
            (entry) => entry.name === "submit_business_view_plan",
          );
          raw = call?.arguments ?? toolResult.content;
          if (raw.trim() !== "") raw = raw.trim();
        } catch {
          raw = "";
        }
      }
      if (raw === "") raw = await deps.ai.complete(planInput);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erreur IA inconnue";
      errors = [
        { code: "AI_FAILED", path: "$ai", message: `Réponse IA inexploitable : ${message}` },
      ];
      const diagnosis = diagnoseBusinessViewErrors(errors, "execution");
      attemptLogs.push({
        attempt: attempts,
        planRaw: raw || null,
        errors,
        diagnosis,
        durationMs: Math.round(performance.now() - started),
      });
      await emit({
        attempt: attempts,
        stage: "ai.plan.completed",
        status: "error",
        message: errors[0]?.message ?? "Erreur IA",
        durationMs: Math.round(performance.now() - started),
        errors,
        diagnosis,
      });
      await emit({
        attempt: attempts,
        stage: "diagnostic.created",
        status: "warning",
        message: diagnosis.violatedRule,
        durationMs: 0,
        errors,
        diagnosis,
      });
      repair = { previousPlan: "", errors, diagnosis };
      continue;
    }
    const planMs = Math.round(performance.now() - started);
    await emit({
      attempt: attempts,
      stage: "ai.plan.completed",
      status: "ok",
      message: "Plan IA reçu",
      durationMs: planMs,
    });
    const normalization = normalizeBusinessViewEnvelope(raw);
    if (normalization.changes.length > 0) {
      await emit({
        attempt: attempts,
        stage: "normalize.completed",
        status: "warning",
        message: normalization.changes.join(" · "),
        durationMs: 0,
      });
    }
    const effectiveRaw = normalization.json;
    const validationStarted = performance.now();
    await emit({
      attempt: attempts,
      stage: "validation.started",
      status: "running",
      message: "Validation du plan",
      durationMs: 0,
    });
    const response = validateBusinessViewResponse(effectiveRaw, input.catalog);
    const validationMs = Math.round(performance.now() - validationStarted);
    if (response.ok && "response" in response) {
      await emit({
        attempt: attempts,
        stage: "validation.completed",
        status: "warning",
        message: `Réponse IA : ${response.kind}`,
        durationMs: validationMs,
      });
      return {
        ok: true,
        kind: response.kind,
        response: response.response,
        attempts,
        trace,
        attemptLogs,
      };
    }
    if (!response.ok || !("value" in response)) {
      errors = response.ok
        ? [{ code: "INVALID_PLAN", path: "$", message: "Réponse IA invalide" }]
        : [...response.errors];
      const diagnosis = diagnoseBusinessViewErrors(errors, "validation");
      attemptLogs.push({
        attempt: attempts,
        planRaw: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        durationMs: planMs + validationMs,
      });
      await emit({
        attempt: attempts,
        stage: "validation.completed",
        status: "error",
        message: diagnosis.rootCause,
        durationMs: validationMs,
        errors,
        diagnosis,
      });
      await emit({
        attempt: attempts,
        stage: "diagnostic.created",
        status: "warning",
        message: diagnosis.violatedRule,
        durationMs: 0,
        errors,
        diagnosis,
      });
      repair = {
        previousPlan: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        lockedSections: lockedSectionsFromRaw(raw, errors),
      };
      continue;
    }
    const validated: ValidatedBusinessViewPlan = response.value;
    const lockedViolation = verifyLockedSections(validated, repair?.lockedSections);
    if (lockedViolation !== null) {
      errors = [
        {
          code: "LOCKED_SECTION_MODIFIED",
          path: `plan.${lockedViolation.section}`,
          message: `La section '${lockedViolation.section}' était valide et ne devait pas être modifiée par la réparation.`,
          expected: lockedViolation.expected,
          received: lockedViolation.received,
        },
      ];
      const diagnosis = diagnoseBusinessViewErrors(errors, "validation");
      repair = { previousPlan: effectiveRaw.slice(0, 24000), errors, diagnosis };
      await emit({
        attempt: attempts,
        stage: "validation.completed",
        status: "error",
        message: errors[0]?.message ?? "Section verrouillée modifiée",
        durationMs: validationMs,
        errors,
        diagnosis,
      });
      continue;
    }
    await emit({
      attempt: attempts,
      stage: "validation.completed",
      status: "ok",
      message: "Plan conforme au DSL v1",
      durationMs: validationMs,
    });
    const compilationStarted = performance.now();
    await emit({
      attempt: attempts,
      stage: "compile.started",
      status: "running",
      message: "Compilation SQL déterministe",
      durationMs: 0,
    });
    const compiled = compileBusinessViewPlan({
      plan: validated as BusinessViewPlan,
      catalog: input.catalog,
      organizationId: input.organizationId,
      parameterValues: validated.testVariables,
    });
    const compilationMs = Math.round(performance.now() - compilationStarted);
    if (!compiled.ok) {
      errors = [...compiled.errors];
      const diagnosis = diagnoseBusinessViewErrors(errors, "compilation");
      attemptLogs.push({
        attempt: attempts,
        planRaw: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        durationMs: planMs + validationMs + compilationMs,
      });
      await emit({
        attempt: attempts,
        stage: "compile.completed",
        status: "error",
        message: diagnosis.rootCause,
        durationMs: compilationMs,
        errors,
        diagnosis,
      });
      await emit({
        attempt: attempts,
        stage: "diagnostic.created",
        status: "warning",
        message: diagnosis.violatedRule,
        durationMs: 0,
        errors,
        diagnosis,
      });
      repair = {
        previousPlan: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        lockedSections: lockedSectionsFromRaw(raw, errors),
      };
      continue;
    }
    await emit({
      attempt: attempts,
      stage: "compile.completed",
      status: "ok",
      message: "SQL compilé et vérifié",
      durationMs: compilationMs,
      sql: compiled.value.sql,
      sqlHash: compiled.value.sqlHash,
    });
    const testStarted = performance.now();
    await emit({
      attempt: attempts,
      stage: "test.started",
      status: "running",
      message: "Exécution automatique du test avec données factices",
      durationMs: 0,
    });
    const execution = await deps.executor.execute({
      organizationId: input.organizationId,
      sql: compiled.value.sql,
      compiled: compiled.value,
      parameters: validated.testVariables,
      maxRows: input.maxRows ?? Math.min(100, input.catalog.maxLimit),
      ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
    });
    const testMs = Math.round(performance.now() - testStarted);
    if (execution.status === "error") {
      errors = [
        {
          code: "EXECUTION_FAILED",
          path: "$execution",
          message: `${execution.code}: ${execution.message}${execution.dbCode ? ` (${execution.dbCode})` : ""}`,
          ...(execution.dbCode === undefined
            ? {}
            : { expected: `Code PostgreSQL ${execution.dbCode}` }),
          ...(execution.dbMessage === undefined ? {} : { received: execution.dbMessage }),
        },
      ];
      const baseDiagnosis = diagnoseBusinessViewErrors(errors, "execution");
      const compilerBug = execution.dbCode === "42601" || execution.dbCode === "42P18";
      const diagnosis: BusinessViewDiagnosis = compilerBug
        ? {
            ...baseDiagnosis,
            category: "compiler",
            rootCause: `SQL compilé invalide : ${execution.dbMessage ?? execution.message}`,
            violatedRule:
              "Le SQL généré par le compilateur doit être syntaxiquement valide pour PostgreSQL.",
            repairInstruction: {
              mustDo: [
                "Conserver le plan tel quel.",
                "Signaler le bug de compilation SQL avec le SQL généré, sqlHash et l’erreur PostgreSQL.",
              ],
              mustNotDo: ["Ne pas régénérer le plan.", "Ne pas modifier les composants valides."],
            },
          }
        : baseDiagnosis;
      attemptLogs.push({
        attempt: attempts,
        planRaw: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        durationMs: planMs + validationMs + compilationMs + testMs,
      });
      await emit({
        attempt: attempts,
        stage: "test.completed",
        status: "error",
        message: execution.message,
        durationMs: testMs,
        errors,
        diagnosis,
        sql: compiled.value.sql,
        sqlHash: compiled.value.sqlHash,
      });
      await emit({
        attempt: attempts,
        stage: "diagnostic.created",
        status: "warning",
        message: diagnosis.violatedRule,
        durationMs: 0,
        errors,
        diagnosis,
        sql: compiled.value.sql,
        sqlHash: compiled.value.sqlHash,
      });
      if (compilerBug) {
        await emit({
          attempt: attempts,
          stage: "run.failed",
          status: "error",
          message: "Bug compilateur SQL détecté : réparation du plan non tentée.",
          durationMs: 0,
          errors,
          diagnosis,
          sql: compiled.value.sql,
          sqlHash: compiled.value.sqlHash,
        });
        const failureAnalysis = await analyzeBusinessViewFailure(
          deps.ai,
          input.question,
          attemptLogs,
        );
        return {
          ok: false,
          kind: "error",
          errors,
          failureAnalysis,
          retryable: failureAnalysis.retryable,
          attempts,
          trace,
          attemptLogs,
        };
      }
      repair = {
        previousPlan: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        lockedSections: lockedSectionsFromRaw(raw, errors),
      };
      continue;
    }
    await emit({
      attempt: attempts,
      stage: "test.completed",
      status: "ok",
      message: `${execution.rowCount} ligne(s) au test`,
      durationMs: testMs,
    });
    const confirmStarted = performance.now();
    await emit({
      attempt: attempts,
      stage: "ai.confirmation.started",
      status: "running",
      message: "L’IA confirme-t-elle que le résultat répond à la question ?",
      durationMs: 0,
    });
    let explanationRaw = "";
    try {
      explanationRaw = await deps.ai.complete({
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
    } catch (error) {
      explanationRaw = "";
      void error;
    }
    const confirmMs = Math.round(performance.now() - confirmStarted);
    const explanation = parseExplanation(explanationRaw);
    if (explanation === null || !explanation.answersQuestion) {
      const emptyAi = explanationRaw.trim() === "";
      errors = [
        {
          code: emptyAi ? "AI_FAILED" : "COMPILATION_FAILED",
          path: emptyAi ? "$ai" : "$confirmation",
          message: emptyAi
            ? "Réponse IA inexploitable : explication vide"
            : explanation === null
              ? "Explication IA invalide"
              : explanation.confirmation || "Le calcul ne répond pas à la question.",
        },
      ];
      const diagnosis = diagnoseBusinessViewErrors(
        errors,
        emptyAi ? "execution" : explanation === null ? "compilation" : "confirmation",
      );
      attemptLogs.push({
        attempt: attempts,
        planRaw: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        durationMs: planMs + validationMs + compilationMs + testMs + confirmMs,
      });
      await emit({
        attempt: attempts,
        stage: "ai.confirmation.completed",
        status: "error",
        message: errors[0]?.message ?? "Confirmation refusée",
        durationMs: confirmMs,
        errors,
        diagnosis,
      });
      await emit({
        attempt: attempts,
        stage: "diagnostic.created",
        status: "warning",
        message: diagnosis.violatedRule,
        durationMs: 0,
        errors,
        diagnosis,
      });
      repair = {
        previousPlan: effectiveRaw.slice(0, 24000),
        errors,
        diagnosis,
        lockedSections: lockedSectionsFromRaw(raw, errors),
      };
      continue;
    }
    await emit({
      attempt: attempts,
      stage: "ai.confirmation.completed",
      status: "ok",
      message: explanation.confirmation,
      durationMs: confirmMs,
    });
    await emit({
      attempt: attempts,
      stage: "explanation.completed",
      status: "ok",
      message: "Explication générée",
      durationMs: 0,
    });
    const visualization = await chooseBusinessViewVisualization(
      deps.ai,
      input.question,
      execution.columns,
      execution.rows,
    );
    await emit({
      attempt: attempts,
      stage: "visualization.completed",
      status: "ok",
      message: `Visualisation proposée : ${visualization.kind}`,
      durationMs: 0,
    });
    attemptLogs.push({
      attempt: attempts,
      planRaw: effectiveRaw.slice(0, 24000),
      errors: [],
      durationMs: planMs + validationMs + compilationMs + testMs + confirmMs,
    });
    return {
      ok: true,
      kind: "plan",
      plan: validated,
      compiled: compiled.value,
      execution,
      explanation,
      visualization,
      attempts,
      trace,
      attemptLogs,
    };
  }
  await emit({
    attempt: attempts,
    stage: "run.failed",
    status: "error",
    message: `Le plan n’a pas pu être validé après ${attempts} tentative(s).`,
    durationMs: 0,
    errors,
  });
  let failureAnalysis: BusinessViewFailureAnalysis;
  try {
    await emit({
      attempt: attempts,
      stage: "analyze.failure.started",
      status: "running",
      message: "Analyse IA des échecs",
      durationMs: 0,
    });
    failureAnalysis = await analyzeBusinessViewFailure(deps.ai, input.question, attemptLogs);
    await emit({
      attempt: attempts,
      stage: "analyze.failure.completed",
      status: "warning",
      message: failureAnalysis.summary,
      durationMs: 0,
    });
  } catch {
    failureAnalysis = deterministicFailureAnalysis(attemptLogs);
  }
  return {
    ok: false,
    kind: "error",
    errors,
    failureAnalysis,
    retryable: failureAnalysis.retryable,
    attempts,
    trace,
    attemptLogs,
  };
}
