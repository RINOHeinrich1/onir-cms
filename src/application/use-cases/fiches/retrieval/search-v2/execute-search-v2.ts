import { AiQuotaExceededError, AiRateLimitError } from "@/application/errors";
import type { AiClient, AiTokenUsage } from "@/application/ports/ai-client";
import type {
  SearchCandidateBatch,
  SearchReadErrorCode,
  SearchTurnIdentity,
  SearchV2Reader,
} from "@/application/ports/search-v2-reader";
import type { Fiche } from "@/domain/entities/fiche";
import {
  normalizeSearchV2PlannerMaxTokens,
  normalizeSearchV2PlannerTimeoutMs,
} from "@/domain/fiche-retrieval";
import type { SearchPlanError } from "@/domain/search-v2/search-errors";
import { SEARCH_V2_LIMITS } from "@/domain/search-v2/search-operators";
import type {
  SearchCondition,
  SearchStrategy,
  ValidatedSearchPlan,
} from "@/domain/search-v2/search-plan";
import { searchFilterKey, validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import {
  buildSearchPlanPrompt,
  SEARCH_PLAN_SYSTEM,
  SEARCH_V2_AI_LIMITS,
  type SearchRepairRequest,
} from "./search-plan-prompt";

type FailureCode =
  | SearchReadErrorCode
  | "INVALID_REQUEST"
  | "INVALID_PLAN"
  | "AI_FAILED"
  | "AI_QUOTA";
export type SearchV2Result = Readonly<{
  status: "ok" | "empty" | "degraded" | "failed";
  records: readonly Fiche[];
  aiCalls: number;
  code?: FailureCode;
}>;
export type SearchV2Input = Readonly<{
  identity: SearchTurnIdentity;
  question: string;
  plannerMaxTokens?: number;
  plannerTimeoutMs?: number;
  signal?: AbortSignal;
}>;
export type SearchV2Phase =
  | "observe"
  | "plan"
  | "validate"
  | "search"
  | "recheck"
  | "repair"
  | "repair_validate"
  | "repair_search"
  | "hydrate";
export type SearchV2PhaseTrace = Readonly<{
  phase: SearchV2Phase;
  durationMs: number;
  status: "ok" | "failed";
}>;
export type SearchV2Dependencies = Readonly<{
  /** Client du tenant courant, instrumenté par la factory existante. */
  ai: AiClient;
  /** Un lecteur neuf, lié au signal et au même tour. Jamais fourni par le navigateur. */
  createReader: (signal: AbortSignal) => SearchV2Reader;
  onPhase?: (trace: SearchV2PhaseTrace) => void;
  onUsage?: (
    operation: "search_v2_plan" | "search_v2_repair",
    usage: AiTokenUsage,
  ) => void | Promise<void>;
}>;

class StopSearch extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

function boundedPrevious(raw: string): string | null {
  return raw.length <= SEARCH_V2_LIMITS.planBytes &&
    new TextEncoder().encode(raw).length <= SEARCH_V2_LIMITS.planBytes
    ? raw
    : null;
}

/** Never repair an oversized global filter set by silently dropping constraints. */
function tooManyFilters(raw: string): boolean {
  if (boundedPrevious(raw) === null) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    return (
      !!parsed &&
      typeof parsed === "object" &&
      "filters" in parsed &&
      Array.isArray(parsed.filters) &&
      parsed.filters.length > SEARCH_V2_LIMITS.filters
    );
  } catch {
    return false;
  }
}

/** Positions du JSON initial, distinctes des positions canoniques du compilateur. */
function originalIds(raw: string): readonly string[] | null {
  if (boundedPrevious(raw) === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("strategies" in parsed) ||
      !Array.isArray(parsed.strategies)
    )
      return null;
    const ids = parsed.strategies.map((entry: unknown) => {
      if (
        !entry ||
        typeof entry !== "object" ||
        !("id" in entry) ||
        typeof entry.id !== "string" ||
        !/^q[1-9][0-9]{0,2}$/.test(entry.id)
      )
        return null;
      return entry.id;
    });
    if (
      !ids.length ||
      ids.length > SEARCH_V2_LIMITS.strategies ||
      ids.some((id) => id === null) ||
      new Set(ids).size !== ids.length
    )
      return null;
    return ids as string[];
  } catch {
    return null;
  }
}

function targetedIds(errors: readonly SearchPlanError[], ids: readonly string[]): string[] {
  return [
    ...new Set(
      errors.flatMap((error) => {
        const id =
          error.section === "strategies" && error.index !== undefined
            ? ids[error.index]
            : undefined;
        return id === undefined ? [] : [id];
      }),
    ),
  ];
}

const key = (strategy: SearchStrategy) =>
  "all" in strategy ? searchFilterKey(strategy.all) : "filter_only";

function keepsFilters(
  plan: ValidatedSearchPlan,
  locked: readonly SearchCondition[],
  complete: boolean,
): boolean {
  if (complete) return searchFilterKey(plan.filters) === searchFilterKey(locked);
  const proposed = new Set(plan.filters.map((filter) => searchFilterKey([filter])));
  return locked.every((filter) => proposed.has(searchFilterKey([filter])));
}

/** Deadline also covers an AI client that ignores cancellation. Its promise stays observed;
 * actual provider cancellation and suppression of queued sends are enforced by the adapter. */
function awaitAi(promise: Promise<string>, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      cleanup();
      reject(new StopSearch("ABORTED"));
    };
    const cleanup = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
    if (signal.aborted) abort();
  });
}

/** One invocation per authenticated turn, one model, no fallback, no open-ended loop. */
export async function executeSearchV2(
  deps: SearchV2Dependencies,
  input: SearchV2Input,
): Promise<SearchV2Result> {
  const controller = new AbortController();
  const plannerMaxTokens = normalizeSearchV2PlannerMaxTokens(input.plannerMaxTokens);
  const plannerTimeoutMs = normalizeSearchV2PlannerTimeoutMs(input.plannerTimeoutMs);
  const end = performance.now() + plannerTimeoutMs;
  const externalAbort = () => controller.abort();
  input.signal?.addEventListener("abort", externalAbort, { once: true });
  if (input.signal?.aborted) externalAbort();
  const timer = setTimeout(() => controller.abort(), plannerTimeoutMs);
  const signal = controller.signal;
  let aiCalls = 0;
  const check = () => {
    if (input.signal?.aborted) throw new StopSearch("ABORTED");
    if (signal.aborted || performance.now() >= end) throw new StopSearch("TIMEOUT");
  };
  const report = (phase: SearchV2Phase, began: number, status: "ok" | "failed") => {
    try {
      deps.onPhase?.({
        phase,
        durationMs: Math.max(0, Math.round(performance.now() - began)),
        status,
      });
    } catch {}
  };
  const failed = (code: FailureCode): SearchV2Result => ({
    status: "failed",
    records: [],
    aiCalls,
    code,
  });
  try {
    check();
    if (!input.question.trim() || input.question.length > SEARCH_V2_AI_LIMITS.questionChars)
      return failed("INVALID_REQUEST");
    const reader = deps.createReader(signal);
    const observeStarted = performance.now();
    const observed = await reader.observe(input.identity);
    report("observe", observeStarted, observed.ok ? "ok" : "failed");
    check();
    if (!observed.ok) return failed(observed.code);
    const context = observed.value;
    if (!context.catalog.length || !context.observation.fields.length)
      return failed("NO_SEARCH_FIELDS");

    const generate = async (repair?: SearchRepairRequest): Promise<string> => {
      check();
      const prompt = buildSearchPlanPrompt(context.observation, input.question, repair);
      if (prompt === null || aiCalls >= 2) throw new StopSearch("INVALID_PLAN");
      aiCalls++;
      const operation = repair === undefined ? "search_v2_plan" : "search_v2_repair";
      let reason: string | null = null;
      let raw: string;
      try {
        raw = await awaitAi(
          deps.ai.complete({
            system: SEARCH_PLAN_SYSTEM,
            messages: [{ role: "user", content: prompt }],
            structured: true,
            reasoning: "disabled",
            maxTokens: plannerMaxTokens,
            singleAttempt: true,
            signal,
            usageOperation: operation,
            onFinishReason: (value) => {
              reason = value;
            },
            ...(deps.onUsage === undefined
              ? {}
              : { onUsage: (usage: AiTokenUsage) => deps.onUsage?.(operation, usage) }),
          }),
          signal,
        );
      } catch (error) {
        check();
        if (error instanceof AiQuotaExceededError || error instanceof AiRateLimitError)
          throw new StopSearch("AI_QUOTA");
        throw new StopSearch("AI_FAILED");
      }
      check();
      // Refusal, tool calls and truncated completions are not executable plans.
      if (reason !== null && reason !== "stop") throw new StopSearch("AI_FAILED");
      return raw;
    };

    const raw = await generate();
    if (tooManyFilters(raw)) return failed("INVALID_PLAN");
    let locked: readonly SearchCondition[] = [];
    let filtersComplete = false;
    let minimumFilters = 0;
    const validation = validateSearchPlan(
      raw,
      context.catalog,
      (filters, complete, invalidCount) => {
        locked = filters;
        filtersComplete = complete;
        minimumFilters = filters.length + invalidCount;
      },
    );
    const ids = originalIds(raw);
    let errors = [...validation.errors];
    let repairIds: readonly string[] | null = ids;
    let pending: readonly SearchStrategy[] = [];
    let invalidCompiled: readonly SearchStrategy[] = [];
    let successful: readonly SearchStrategy[] = [];
    const batches: SearchCandidateBatch[] = [];
    let degraded: FailureCode | undefined;
    if (validation.ok) {
      const first = await reader.search(context, validation.plan, "combined");
      check();
      if (first.ok) {
        batches.push(first.value);
        successful = validation.plan.strategies;
        repairIds = targetedIds(validation.errors, ids ?? []);
      } else if (
        first.code === "INVALID_PLAN" &&
        first.errors.length &&
        first.errors.every((error) => error.section === "strategies")
      ) {
        const bad = targetedIds(
          first.errors,
          validation.plan.strategies.map((strategy) => strategy.id),
        );
        if (!bad.length) return failed("INVALID_PLAN");
        pending = validation.plan.strategies.filter((strategy) => !bad.includes(strategy.id));
        invalidCompiled = validation.plan.strategies.filter((strategy) =>
          bad.includes(strategy.id),
        );
        repairIds = [...new Set([...targetedIds(validation.errors, ids ?? []), ...bad])];
        // Compiler positions refer to the canonical plan. Remap to the initial JSON.
        errors = [
          ...validation.errors,
          ...first.errors.map((error) => ({
            ...error,
            index: ids?.indexOf(validation.plan.strategies[error.index ?? -1]?.id ?? "") ?? -1,
          })),
        ];
      } else return failed(first.code);
    }

    if (errors.length) {
      degraded = "INVALID_PLAN";
      const repair: SearchRepairRequest = {
        previousPlan: boundedPrevious(raw),
        errors,
        strategyIds: repairIds,
        lockedFilters: locked,
        filtersComplete,
        minimumFilters,
      };
      // If no target is identifiable after a successful execution, do not speculate.
      if (repairIds === null || repairIds.length > 0) {
        const authorized = await reader.recheck(context);
        check();
        if (!authorized.ok) return failed(authorized.code);
        let correction: string | undefined;
        try {
          correction = await generate(repair);
        } catch (error) {
          check();
          if (!(error instanceof StopSearch)) throw error;
          degraded = error.code;
        }
        if (correction !== undefined && correction !== raw) {
          const repaired = validateSearchPlan(correction, context.catalog);
          const repairedIds = originalIds(correction);
          if (
            repaired.ok &&
            !repaired.errors.length &&
            repairedIds !== null &&
            (repairIds === null || repairedIds.every((id) => repairIds.includes(id))) &&
            repaired.plan.filters.length >= minimumFilters &&
            keepsFilters(repaired.plan, locked, filtersComplete) &&
            !(
              ids &&
              ids.length > 1 &&
              repaired.plan.strategies.some((strategy) => "kind" in strategy)
            ) &&
            !repaired.plan.strategies.some((strategy) =>
              invalidCompiled.some((other) => key(other) === key(strategy)),
            ) &&
            !repaired.plan.strategies.some((strategy) =>
              [...successful, ...pending].some(
                (other) => key(other) === key(strategy) || other.id === strategy.id,
              ),
            ) &&
            successful.length + pending.length + repaired.plan.strategies.length <=
              SEARCH_V2_LIMITS.strategies
          ) {
            // If compilation failed before execution, carry forward untouched strategies.
            const revalidated = validateSearchPlan(
              JSON.stringify({
                version: 1,
                filters: repaired.plan.filters,
                strategies: [...pending, ...repaired.plan.strategies],
              }),
              context.catalog,
            );
            if (revalidated.ok && !revalidated.errors.length) {
              const second = await reader.search(context, revalidated.plan, "combined");
              check();
              if (second.ok) {
                batches.push(second.value);
                // A correction may omit failed IDs; mark that case degraded.
                if (repairIds === null || repairIds.every((id) => repairedIds.includes(id)))
                  degraded = undefined;
              } else if (second.code !== "INVALID_PLAN") return failed(second.code);
            }
          }
        }
      }
    }
    if (!batches.length) return failed(degraded ?? "INVALID_PLAN");
    const scores = new Map<string, number>();
    for (const batch of batches) {
      for (const candidate of batch.candidates) {
        scores.set(candidate.recordId, (scores.get(candidate.recordId) ?? 0) + candidate.score);
      }
    }
    const selected = [...scores]
      .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, context.maxCandidates)
      .slice(0, context.maxResults)
      .map(([id]) => id);
    if (!selected.length)
      return {
        status: degraded ? "degraded" : "empty",
        records: [],
        aiCalls,
        ...(degraded === undefined ? {} : { code: degraded }),
      };
    const hydrateStarted = performance.now();
    const hydrated = await reader.hydrate(context, batches, selected);
    report("hydrate", hydrateStarted, hydrated.ok ? "ok" : "failed");
    check();
    if (!hydrated.ok) return failed(hydrated.code);
    return {
      status: degraded ? "degraded" : hydrated.value.length ? "ok" : "empty",
      records: hydrated.value,
      aiCalls,
      ...(degraded === undefined ? {} : { code: degraded }),
    };
  } catch (error) {
    if (input.signal?.aborted) return failed("ABORTED");
    if (signal.aborted || performance.now() >= end) return failed("TIMEOUT");
    return failed(error instanceof StopSearch ? error.code : "DB_ERROR");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", externalAbort);
    controller.abort();
  }
}
