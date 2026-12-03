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
};

export type RetrieveFicheIdsResult = {
  ids: string[];
  strategy: FicheRetrievalMode;
  fallbackUsed: boolean;
};

async function runSearch(search: () => Promise<string[]>): Promise<string[]> {
  try {
    return await search();
  } catch {
    return [];
  }
}

async function runIndex(input: IndexRetrievalInput | undefined): Promise<string[]> {
  if (input === undefined) return [];
  return selectFicheIdsByIndex(
    { ai: input.ai },
    {
      question: input.question,
      candidates: input.candidates,
      fields: input.fields,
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
    return { ids: await runIndex(input.index), strategy: "index", fallbackUsed: false };
  }
  if (input.mode === "search") {
    return { ids: await runSearch(input.search), strategy: "search", fallbackUsed: false };
  }

  const searched = await runSearch(input.search);
  if (searched.length > 0) {
    return { ids: searched, strategy: "hybrid", fallbackUsed: false };
  }
  const indexed = await runIndex(input.index);
  return {
    ids: indexed,
    strategy: "hybrid",
    fallbackUsed: indexed.length > 0,
  };
}
