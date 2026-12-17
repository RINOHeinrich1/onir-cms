import { AiQuotaExceededError, AiRateLimitError } from "@/application/errors";
import type { AiClient, AiTokenUsage } from "@/application/ports/ai-client";
import type { SearchTurnIdentity, SearchV2Reader } from "@/application/ports/search-v2-reader";
import type { SearchV2Result } from "@/application/use-cases/fiches/retrieval/search-v2/execute-search-v2";
import type { Fiche } from "@/domain/entities/fiche";
import {
  normalizeSearchV2PlannerMaxTokens,
  normalizeSearchV2PlannerTimeoutMs,
} from "@/domain/fiche-retrieval";
import {
  isValidatedV3ForCatalog,
  type ValidatedSearchV3Intent,
  validateSearchV3Intent,
} from "@/domain/search-v3/search-intent";
import {
  isValidatedV4ForCatalog,
  type ValidatedSearchV4Intent,
  validateSearchV4Intent,
  withoutSearchV4Filters,
} from "@/domain/search-v4/search-intent";
import {
  buildSearchV4Prompt,
  SEARCH_V4_SYSTEM,
  type SearchV4RepairRequest,
} from "./search-v4-prompt";

class StopV4 extends Error {
  constructor(readonly code: "AI_FAILED" | "TIMEOUT" | "AI_QUOTA" | "INVALID_PLAN") {
    super(code);
  }
}

function awaitAi(promise: Promise<string>, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(new StopV4("TIMEOUT"));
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

export type SearchV4Input = Readonly<{
  identity: SearchTurnIdentity;
  question: string;
  plannerMaxTokens?: number;
  plannerTimeoutMs?: number;
  signal?: AbortSignal;
}>;
export type SearchV4Dependencies = Readonly<{
  ai: AiClient;
  createReader: (signal: AbortSignal) => SearchV2Reader;
  onPhase?: (trace: { phase: string; durationMs: number; status: "ok" | "failed" }) => void;
  onUsage?: (
    operation: "search_v4_intent" | "search_v4_repair",
    usage: AiTokenUsage,
  ) => void | Promise<void>;
}>;

function selectIds(
  candidates: readonly { recordId: string; score: number }[],
  keywords: number,
  maxCandidates: number,
  maxResults: number,
): string[] {
  let retained = [...candidates];
  if (keywords > 0) {
    const matched = retained.filter((candidate) => candidate.score > 1);
    if (matched.length > 0) retained = matched;
  }
  return retained
    .sort(
      (a, b) =>
        b.score - a.score || (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0),
    )
    .slice(0, maxCandidates)
    .slice(0, maxResults)
    .map((candidate) => candidate.recordId);
}

export async function executeSearchV4(
  deps: SearchV4Dependencies,
  input: SearchV4Input,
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
      throw new StopV4("TIMEOUT");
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
    const classes = context.classes ?? [];

    const generate = async (repair?: SearchV4RepairRequest): Promise<string> => {
      check();
      if (aiCalls >= 2) throw new StopV4("INVALID_PLAN");
      const prompt = buildSearchV4Prompt(context, input.question, repair);
      if (prompt === null) throw new StopV4("INVALID_PLAN");
      aiCalls++;
      const operation = repair === undefined ? "search_v4_intent" : "search_v4_repair";
      let reason: string | null = null;
      try {
        const raw = await awaitAi(
          deps.ai.complete({
            system: SEARCH_V4_SYSTEM,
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
        if (reason !== null && reason !== "stop") throw new StopV4("AI_FAILED");
        return raw;
      } catch (error) {
        if (error instanceof StopV4) throw error;
        if (error instanceof AiQuotaExceededError || error instanceof AiRateLimitError)
          throw new StopV4("AI_QUOTA");
        throw new StopV4("AI_FAILED");
      }
    };

    pauseBudget();
    const raw = await generate();
    resumeBudget();
    let validation = validateSearchV4Intent(raw, context.catalog, classes);
    if (!validation.ok) {
      const repair: SearchV4RepairRequest = {
        previousIntent: raw.length <= 24 * 1024 ? raw : null,
        errors: validation.errors,
      };
      await reader.recheck(context);
      pauseBudget();
      check();
      const corrected = await generate(repair);
      resumeBudget();
      const repaired = validateSearchV4Intent(corrected, context.catalog, classes);
      if (!repaired.ok) return failed("INVALID_PLAN");
      validation = repaired;
    }
    if (!validation.ok || !isValidatedV4ForCatalog(validation.intent, context.catalog)) {
      return failed("INVALID_PLAN");
    }
    const intent: ValidatedSearchV4Intent = validation.intent;
    resumeBudget();

    if (intent.classes.length === 0) {
      const v3Json = JSON.stringify({
        version: 1,
        filters: intent.filters,
        keywords: intent.keywords,
      });
      const v3 = validateSearchV3Intent(v3Json, context.catalog);
      if (!v3.ok || !isValidatedV3ForCatalog(v3.intent, context.catalog))
        return failed("INVALID_PLAN");
      if (reader.searchV3 === undefined) return failed("AI_FAILED");
      const fallback = await reader.searchV3(context, v3.intent as ValidatedSearchV3Intent);
      check();
      if (!fallback.ok) return failed(fallback.code);
      const selected = selectIds(
        fallback.value.candidates,
        0,
        context.maxCandidates,
        context.maxResults,
      );
      if (selected.length === 0) return { status: "empty", records: [], aiCalls };
      const hydrated = await reader.hydrate(context, [fallback.value], selected, intent.projection);
      check();
      if (!hydrated.ok) return failed(hydrated.code);
      return {
        status: hydrated.value.length ? "ok" : "empty",
        records: hydrated.value as readonly Fiche[],
        aiCalls,
      };
    }

    if (reader.searchV4 === undefined) return failed("AI_FAILED");
    let searched = await reader.searchV4(context, intent);
    check();
    if (!searched.ok) return failed(searched.code);
    if (searched.value.candidates.length === 0 && intent.filters.length > 0) {
      const fallbackIntent = withoutSearchV4Filters(intent);
      const fallbackSearched = await reader.searchV4(context, fallbackIntent);
      check();
      if (!fallbackSearched.ok) return failed(fallbackSearched.code);
      searched = fallbackSearched;
    }
    const selected = selectIds(
      searched.value.candidates,
      intent.keywords.length,
      context.maxCandidates,
      context.maxResults,
    );
    if (selected.length === 0) return { status: "empty", records: [], aiCalls };
    const hydrated = await reader.hydrate(context, [searched.value], selected, intent.projection);
    check();
    if (!hydrated.ok) return failed(hydrated.code);
    return {
      status: hydrated.value.length ? "ok" : "empty",
      records: hydrated.value as readonly Fiche[],
      aiCalls,
    };
  } catch (error) {
    if (input.signal?.aborted) return failed("ABORTED");
    if (error instanceof StopV4)
      return failed(error.code === "INVALID_PLAN" ? "INVALID_PLAN" : error.code);
    if (signal.aborted || performance.now() >= end) return failed("TIMEOUT");
    return failed("DB_ERROR");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
    controller.abort();
  }
}
