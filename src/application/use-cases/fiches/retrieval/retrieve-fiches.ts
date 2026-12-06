import type { AiClient } from "@/application/ports/ai-client";
import type {
  FicheIndexCandidate,
  FicheIndexField,
  FicheRetrievalMode,
} from "@/domain/fiche-retrieval";
import { selectFicheIdsByIndex } from "./select-fiches-by-index";

export type IndexRetrievalInput = {
  ai: AiClient;
  question: string;
  candidates: readonly FicheIndexCandidate[];
  fields: readonly FicheIndexField[];
  maxCandidates?: number;
  maxResults?: number;
};

export type RetrieveFicheIdsInput = {
  mode: FicheRetrievalMode;
  search: () => Promise<string[]>;
  index?: IndexRetrievalInput;
  onFailure?: (
    code: "search_failed" | "index_unavailable" | "ai_failed" | "invalid_response",
  ) => void;
};

export type RetrieveFicheIdsResult = {
  ids: string[];
  strategy: FicheRetrievalMode;
  fallbackUsed: boolean;
};

async function runSearch(input: RetrieveFicheIdsInput): Promise<string[]> {
  try {
    return await input.search();
  } catch {
    input.onFailure?.("search_failed");
    return [];
  }
}

async function runIndex(request: RetrieveFicheIdsInput): Promise<string[]> {
  const input = request.index;
  if (input === undefined) {
    request.onFailure?.("index_unavailable");
    return [];
  }
  return selectFicheIdsByIndex(
    { ai: input.ai },
    {
      question: input.question,
      candidates: input.candidates,
      fields: input.fields,
      ...(request.onFailure === undefined ? {} : { onFailure: request.onFailure }),
      ...(input.maxCandidates === undefined ? {} : { maxCandidates: input.maxCandidates }),
      ...(input.maxResults === undefined ? {} : { maxResults: input.maxResults }),
    },
  );
}

/**
 * Orchestration unique des stratégies de récupération (ADR-0141).
 * Le fallback hybride ne s'exécute que si la recherche ne retourne aucun ID.
 */
export async function retrieveFicheIds(
  input: RetrieveFicheIdsInput,
): Promise<RetrieveFicheIdsResult> {
  if (input.mode === "index") {
    return { ids: await runIndex(input), strategy: "index", fallbackUsed: false };
  }
  if (input.mode === "search") {
    return { ids: await runSearch(input), strategy: "search", fallbackUsed: false };
  }

  if (input.mode !== "hybrid") {
    input.onFailure?.("search_failed");
    return { ids: [], strategy: input.mode, fallbackUsed: false };
  }
  const searched = await runSearch(input);
  if (searched.length > 0) {
    return { ids: searched, strategy: "hybrid", fallbackUsed: false };
  }
  const indexed = await runIndex(input);
  return {
    ids: indexed,
    strategy: "hybrid",
    fallbackUsed: indexed.length > 0,
  };
}
