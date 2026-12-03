/** Stratégies de récupération des fiches (ADR-0141). */
export const FICHE_RETRIEVAL_MODES = ["index", "search", "hybrid"] as const;
export type FicheRetrievalMode = (typeof FICHE_RETRIEVAL_MODES)[number];

export type FicheIndexField = {
  name: string;
  label?: string;
  multiple?: boolean;
};

export type FicheRetrievalConfig = {
  mode: FicheRetrievalMode;
  indexFields: FicheIndexField[];
  maxCandidates?: number;
  maxResults?: number;
  fallback?: "index" | "title";
};

export type FicheIndexCandidate = {
  id: string;
  /** Valeurs indexées par nom de champ. */
  values: Record<string, string[]>;
};
