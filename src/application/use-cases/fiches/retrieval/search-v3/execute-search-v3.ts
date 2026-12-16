import { AiQuotaExceededError, AiRateLimitError } from "@/application/errors";
import type { AiClient, AiTokenUsage } from "@/application/ports/ai-client";
import type { SearchTurnIdentity, SearchV2Reader } from "@/application/ports/search-v2-reader";
import type { SearchV2Result } from "@/application/use-cases/fiches/retrieval/search-v2/execute-search-v2";
import type { Fiche } from "@/domain/entities/fiche";
import {
  normalizeSearchV2PlannerMaxTokens,
  normalizeSearchV2PlannerTimeoutMs,
} from "@/domain/fiche-retrieval";
import { searchFilterKey, validateSearchFilters } from "@/domain/search-v2/search-plan-validator";
import {
  isValidatedV3ForCatalog,
  type ValidatedSearchV3Intent,
  validateSearchV3Intent,
} from "@/domain/search-v3/search-intent";
import {
  buildSearchV3Prompt,
  SEARCH_V3_SYSTEM,
  type SearchV3RepairRequest,
} from "./search-intent-prompt";

class StopV3 extends Error {
  constructor(readonly code: "AI_FAILED" | "TIMEOUT" | "AI_QUOTA" | "INVALID_PLAN") {
    super(code);
  }
}

function awaitAi(promise: Promise<string>, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(new StopV3("TIMEOUT"));
    };
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
    if (signal.aborted) abort();
  });
}

export type SearchV3Input = Readonly<{
  identity: SearchTurnIdentity;
  question: string;
  plannerMaxTokens?: number;
  plannerTimeoutMs?: number;
  signal?: AbortSignal;
}>;
export type SearchV3Dependencies = Readonly<{
  ai: AiClient;
  createReader: (signal: AbortSignal) => SearchV2Reader;
  onPhase?: (trace: { phase: string; durationMs: number; status: "ok" | "failed" }) => void;
  onUsage?: (
    operation: "search_v3_intent" | "search_v3_repair",
    usage: AiTokenUsage,
  ) => void | Promise<void>;
}>;

export async function executeSearchV3(
  deps: SearchV3Dependencies,
  input: SearchV3Input,
): Promise<SearchV2Result> {
  const controller = new AbortController();
  const maxTokens = normalizeSearchV2PlannerMaxTokens(input.plannerMaxTokens);
  const timeoutMs = normalizeSearchV2PlannerTimeoutMs(input.plannerTimeoutMs);
  const end = performance.now() + timeoutMs;
  const abort = () => controller.abort();
  input.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  const signal = controller.signal;
  let aiCalls = 0;
  const check = () => {
    if (input.signal?.aborted || signal.aborted || performance.now() >= end)
      throw new StopV3("TIMEOUT");
  };
  const failed = (code: SearchV2Result["code"]): SearchV2Result => ({
    status: "failed",
    records: [],
    aiCalls,
    ...(code === undefined ? {} : { code }),
  });
  try {
    check();
    if (!input.question.trim()) return failed("INVALID_REQUEST");
    const reader = deps.createReader(signal);
    let budgetPaused = false;
    const pauseBudget = () => {
      if (!budgetPaused) {
        reader.pauseBudget?.();
        budgetPaused = true;
      }
    };
    const resumeBudget = () => {
      if (budgetPaused) {
        reader.resumeBudget?.();
        budgetPaused = false;
      }
    };
    const observed = await reader.observe(input.identity);
    check();
    if (!observed.ok) return failed(observed.code);
    const context = observed.value;
    if (!context.catalog.length) return failed("NO_SEARCH_FIELDS");

    const generate = async (repair?: SearchV3RepairRequest): Promise<string> => {
      check();
      if (aiCalls >= 2) throw new StopV3("INVALID_PLAN");
      const prompt = buildSearchV3Prompt(context.observation, input.question, repair);
      if (prompt === null) throw new StopV3("INVALID_PLAN");
      aiCalls++;
      const operation = repair === undefined ? "search_v3_intent" : "search_v3_repair";
      let reason: string | null = null;
      try {
        const raw = await awaitAi(
          deps.ai.complete({
            system: SEARCH_V3_SYSTEM,
            messages: [{ role: "user", content: prompt }],
            structured: true,
            reasoning: "disabled",
            maxTokens,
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
        check();
        if (reason !== null && reason !== "stop") throw new StopV3("AI_FAILED");
        return raw;
      } catch (error) {
        if (error instanceof StopV3) throw error;
        if (error instanceof AiQuotaExceededError || error instanceof AiRateLimitError)
          throw new StopV3("AI_QUOTA");
        throw new StopV3("AI_FAILED");
      }
    };

    pauseBudget();
    let raw = await generate();
    resumeBudget();
    let validation = validateSearchV3Intent(raw, context.catalog);
    if (!validation.ok) {
      const locked = canonicalFiltersFromRaw(raw, context.catalog);
      const repair: SearchV3RepairRequest = {
        previousIntent: raw.length <= 24 * 1024 ? raw : null,
        errors: validation.errors,
        lockedFilters: locked,
      };
      await reader.recheck(context);
      pauseBudget();
      check();
      const corrected = await generate(repair);
      resumeBudget();
      const repaired = validateSearchV3Intent(corrected, context.catalog);
      if (!repaired.ok) return failed("INVALID_PLAN");
      if (locked !== null && searchFilterKey(repaired.intent.filters) !== locked) {
        return failed("INVALID_PLAN");
      }
      raw = corrected;
      validation = repaired;
    }
    if (!validation.ok || !isValidatedV3ForCatalog(validation.intent, context.catalog)) {
      return failed("INVALID_PLAN");
    }
    const intent: ValidatedSearchV3Intent = validation.intent;
    if (reader.searchV3 === undefined) return failed("AI_FAILED");
    resumeBudget();
    const searched = await reader.searchV3(context, intent);
    check();
    if (!searched.ok) return failed(searched.code);
    const selected = [...searched.value.candidates]
      .sort(
        (a, b) =>
          b.score - a.score || (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0),
      )
      .slice(0, context.maxCandidates)
      .slice(0, context.maxResults)
      .map((candidate) => candidate.recordId);
    if (selected.length === 0) return { status: "empty", records: [], aiCalls };
    const hydrated = await reader.hydrate(context, [searched.value], selected);
    check();
    if (!hydrated.ok) return failed(hydrated.code);
    return {
      status: hydrated.value.length ? "ok" : "empty",
      records: hydrated.value as readonly Fiche[],
      aiCalls,
    };
  } catch (error) {
    if (input.signal?.aborted) return failed("ABORTED");
    if (error instanceof StopV3)
      return failed(error.code === "INVALID_PLAN" ? "INVALID_PLAN" : error.code);
    if (signal.aborted || performance.now() >= end) return failed("TIMEOUT");
    return failed("DB_ERROR");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
    controller.abort();
  }
}

function canonicalFiltersFromRaw(
  raw: string,
  catalog: Parameters<typeof validateSearchFilters>[1],
): string | null {
  try {
    const parsed = JSON.parse(raw) as { filters?: unknown };
    if (!Array.isArray(parsed.filters)) return null;
    const checked = validateSearchFilters(parsed.filters, catalog);
    return checked.errors.length === 0 ? searchFilterKey(checked.filters) : null;
  } catch {
    return null;
  }
}
