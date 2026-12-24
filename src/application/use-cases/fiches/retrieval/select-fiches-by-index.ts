import type { AiClient } from "@/application/ports/ai-client";
import {
  type FicheIndexCandidate,
  type FicheIndexField,
  hasIndexableCandidateValues,
  indexedCandidateValues,
} from "@/domain/fiche-retrieval";
import { rankFicheIndexCandidates } from "./search-fiches-by-index";

export const MAX_INDEX_CANDIDATES = 40;
export const DEFAULT_INDEX_MAX_RESULTS = 5;
const MAX_VALUE_CHARS = 160;

export type SelectFichesByIndexInput = {
  question: string;
  candidates: readonly FicheIndexCandidate[];
  fields: readonly FicheIndexField[];
  maxCandidates?: number;
  maxResults?: number;
  onFailure?: (code: "ai_failed" | "invalid_response") => void;
};

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_VALUE_CHARS);
}

/** Catalogue stable présenté au LLM : l'identifiant est l'autorité, pas le titre. */
export function buildFicheIndexCatalog(
  candidates: readonly FicheIndexCandidate[],
  fields: readonly FicheIndexField[],
): string {
  return candidates
    .flatMap((candidate) => {
      const values = fields.flatMap((field) => {
        const raw = indexedCandidateValues(candidate, field.name);
        const shown = raw.map(clean).filter((value) => value !== "");
        if (shown.length === 0) return [];
        return [`${field.label ?? field.name}: ${shown.join(", ")}`];
      });
      return values.length === 0 ? [] : [`[${candidate.id}] ${values.join(" | ")}`];
    })
    .join("\n");
}

function positiveInt(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.trunc(value)));
}

/**
 * Sélection par index : le LLM choisit des identifiants stables parmi les
 * valeurs d'index. Aucun contenu complet n'est envoyé dans le prompt.
 */
export async function selectFicheIdsByIndex(
  deps: { ai: AiClient },
  input: SelectFichesByIndexInput,
): Promise<string[]> {
  const question = input.question.trim();
  const maxCandidates = positiveInt(
    input.maxCandidates,
    MAX_INDEX_CANDIDATES,
    MAX_INDEX_CANDIDATES,
  );
  const maxResults = positiveInt(input.maxResults, DEFAULT_INDEX_MAX_RESULTS, 50);
  const candidates = rankFicheIndexCandidates(input)
    .filter((candidate) => hasIndexableCandidateValues(candidate, input.fields))
    .slice(0, maxCandidates);
  if (question === "" || candidates.length === 0 || input.fields.length === 0) return [];

  const catalog = buildFicheIndexCatalog(candidates, input.fields);
  let raw: string;
  try {
    raw = await deps.ai.complete({
      system: [
        "Tu sélectionnes des fiches internes utiles pour répondre.",
        'Réponds UNIQUEMENT avec du JSON strict : {"ficheIds": ["identifiant", ...]}.',
        "Utilise exclusivement les identifiants du catalogue. Liste vide [] si rien n'est utile.",
        "Aucun autre texte, aucun titre inventé.",
      ].join("\n"),
      messages: [
        {
          role: "user",
          content: `Fiches disponibles :\n${catalog}\n\nQuestion du visiteur : ${question}`,
        },
      ],
      maxTokens: 180,
      structured: true,
    });
  } catch {
    input.onFailure?.("ai_failed");
    return [];
  }

  let ids: unknown;
  try {
    const parsed: unknown = JSON.parse(raw);
    ids =
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).ficheIds
        : undefined;
  } catch {
    input.onFailure?.("invalid_response");
    return [];
  }
  if (!Array.isArray(ids)) {
    input.onFailure?.("invalid_response");
    return [];
  }

  const known = new Set(candidates.map((candidate) => candidate.id));
  const selected: string[] = [];
  for (const value of ids) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!known.has(id) || selected.includes(id)) continue;
    selected.push(id);
    if (selected.length >= maxResults) break;
  }
  return selected;
}
