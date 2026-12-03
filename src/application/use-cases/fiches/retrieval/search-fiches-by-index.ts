import type { FicheIndexCandidate, FicheIndexField } from "@/domain/fiche-retrieval";

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Recherche lexicale locale sur les champs d'index.
 * Aucun appel IA : utile pour le mode `search` et le premier étage de `hybrid`.
 */
export function searchFicheIdsByIndex(input: {
  question: string;
  candidates: readonly FicheIndexCandidate[];
  fields: readonly FicheIndexField[];
  maxCandidates?: number;
  maxResults?: number;
}): string[] {
  const question = normalize(input.question).trim();
  if (question === "") return [];
  const tokens = [...new Set(question.split(/\s+/).filter((token) => token.length > 1))];
  if (tokens.length === 0) return [];
  const maxCandidates = Math.max(1, Math.min(input.maxCandidates ?? 40, 40));
  const maxResults = Math.max(1, Math.min(input.maxResults ?? 5, 50));

  const scored = input.candidates.slice(0, maxCandidates).flatMap((candidate) => {
    const haystack = normalize(
      input.fields.flatMap((field) => candidate.values[field.name] ?? []).join(" "),
    );
    const score = tokens.reduce(
      (total, token) => (haystack.includes(token) ? total + 1 : total),
      0,
    );
    return score > 0 ? [{ id: candidate.id, score }] : [];
  });
  return scored
    .sort((left, right) => right.score - left.score)
    .slice(0, maxResults)
    .map((entry) => entry.id);
}
