import type { TemplateFieldType } from "@/domain/entities/chat-template";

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
