import type { TemplateField, TemplateFieldType } from "@/domain/entities/chat-template";

/** Stratégies de récupération des fiches (ADR-0141). */
export const FICHE_RETRIEVAL_MODES = [
  "index",
  "search",
  "hybrid",
  "search_v2",
  "search_v3",
  "search_v4",
] as const;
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
  /** Budget de tokens de complétion du planificateur Search V2 (ADR-0182). */
  plannerMaxTokens?: number;
  /** Budget total du planificateur Search V2 en millisecondes. */
  plannerTimeoutMs?: number;
};

export type FicheIndexCandidate = {
  id: string;
  /** Valeurs indexées par nom de champ. */
  values: Record<string, string[]>;
};

/** Capacités de l'index textuel actuel, indépendantes du modèle métier. */
const INDEXABLE_FIELD_TYPES: ReadonlySet<TemplateFieldType> = new Set([
  "text",
  "textarea",
  "select",
  "multi",
  "url",
  "email",
  "number",
  "date",
]);

export function isIndexableFicheField(type: TemplateFieldType): boolean {
  return INDEXABLE_FIELD_TYPES.has(type);
}

/** Valeurs par défaut communes au runtime et à l'éditeur de récupération. */
export const DEFAULT_RETRIEVAL_MAX_CANDIDATES = 40;
export const DEFAULT_RETRIEVAL_MAX_RESULTS = 5;
export const DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS = 4096;
export const MIN_SEARCH_V2_PLANNER_MAX_TOKENS = 256;
export const MAX_SEARCH_V2_PLANNER_MAX_TOKENS = 8192;
export const DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS = 20000;
export const MIN_SEARCH_V2_PLANNER_TIMEOUT_MS = 3000;
export const MAX_SEARCH_V2_PLANNER_TIMEOUT_MS = 60000;

export function normalizeSearchV2PlannerMaxTokens(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(
        MIN_SEARCH_V2_PLANNER_MAX_TOKENS,
        Math.min(MAX_SEARCH_V2_PLANNER_MAX_TOKENS, Math.trunc(value)),
      )
    : DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS;
}

export function normalizeSearchV2PlannerTimeoutMs(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(
        MIN_SEARCH_V2_PLANNER_TIMEOUT_MS,
        Math.min(MAX_SEARCH_V2_PLANNER_TIMEOUT_MS, Math.trunc(value)),
      )
    : DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS;
}

/** Aucun nom de champ ni modèle métier implicite. Un index vide reste vide. */
export function defaultModelRetrieval(
  fields: readonly Pick<TemplateField, "name" | "label" | "type">[],
): FicheRetrievalConfig {
  return {
    mode: "index",
    indexFields: fields
      .filter((field) => isIndexableFicheField(field.type))
      .map((field) => ({ name: field.name, label: field.label })),
    maxCandidates: DEFAULT_RETRIEVAL_MAX_CANDIDATES,
    maxResults: DEFAULT_RETRIEVAL_MAX_RESULTS,
  };
}

export function ficheIndexValues(type: TemplateFieldType, raw: unknown): string[] {
  if (!isIndexableFicheField(type)) return [];
  const values = Array.isArray(raw) ? raw : [raw];
  return values.flatMap((value) => {
    if (typeof value === "string" && value.trim() !== "") return [value.trim()];
    if (typeof value === "number" && Number.isFinite(value)) return [String(value)];
    return [];
  });
}

export function indexedCandidateValues(candidate: FicheIndexCandidate, name: string): string[] {
  const values = Object.hasOwn(candidate.values, name) ? candidate.values[name] : undefined;
  return Array.isArray(values) ? values : [];
}

export function hasIndexableCandidateValues(
  candidate: FicheIndexCandidate,
  fields: readonly FicheIndexField[],
): boolean {
  return fields.some((field) =>
    indexedCandidateValues(candidate, field.name).some((value) => value.trim() !== ""),
  );
}
