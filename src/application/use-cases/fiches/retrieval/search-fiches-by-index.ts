import {
  type FicheIndexCandidate,
  type FicheIndexField,
  indexedCandidateValues,
} from "@/domain/fiche-retrieval";

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

type RankingInput = {
  question: string;
  candidates: readonly FicheIndexCandidate[];
  fields: readonly FicheIndexField[];
};

function scoreCandidates(input: RankingInput) {
  const tokens = [
    ...new Set(
      normalize(input.question)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((token) => token.length > 1),
    ),
  ];
  return input.candidates
    .map((candidate) => {
      const haystack = normalize(
        input.fields.flatMap((field) => indexedCandidateValues(candidate, field.name)).join(" "),
      );
      const score = tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0);
      return { candidate, score };
    })
    .sort((left, right) => right.score - left.score);
}

/** Classement lexical préalable ; ordre initial conservé pour les égalités. */
export function rankFicheIndexCandidates(input: RankingInput): FicheIndexCandidate[] {
  return scoreCandidates(input).map((entry) => entry.candidate);
}

/** Recherche sur tous les candidats autorisés avant application des plafonds. */
export function searchFicheIdsByIndex(
  input: RankingInput & {
    maxCandidates?: number;
    maxResults?: number;
  },
): string[] {
  const maxCandidates = Math.max(1, Math.min(input.maxCandidates ?? 40, 40));
  const maxResults = Math.max(1, Math.min(input.maxResults ?? 5, 50));
  return scoreCandidates(input)
    .filter((entry) => entry.score > 0)
    .slice(0, Math.min(maxCandidates, maxResults))
    .map((entry) => entry.candidate.id);
}
