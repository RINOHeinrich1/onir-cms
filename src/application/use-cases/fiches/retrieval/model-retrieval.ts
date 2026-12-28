import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  DEFAULT_RETRIEVAL_MAX_CANDIDATES,
  DEFAULT_RETRIEVAL_MAX_RESULTS,
  defaultModelRetrieval,
  FICHE_RETRIEVAL_MODES,
  type FicheIndexField,
  type FicheRetrievalConfig,
  isIndexableFicheField,
  normalizeSearchV2PlannerMaxTokens,
  normalizeSearchV2PlannerTimeoutMs,
} from "@/domain/fiche-retrieval";
import { isSearchFieldType } from "@/domain/search-v2/search-operators";

function positive(value: unknown, fallback: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(1, Math.min(max, Math.trunc(value)))
    : fallback;
}

function field(value: unknown): FicheIndexField | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name.trim() === "") return null;
  return {
    name: record.name.trim(),
    ...(typeof record.label === "string" ? { label: record.label } : {}),
    ...(record.multiple === true ? { multiple: true } : {}),
  };
}

/** Normalise un retrieval stocké en JSONB ; null si inexploitable. */
export function parseRetrieval(value: unknown): FicheRetrievalConfig | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!FICHE_RETRIEVAL_MODES.includes(record.mode as never)) return null;
  const fields = Array.isArray(record.indexFields)
    ? record.indexFields.flatMap((entry) => {
        const parsed = field(entry);
        return parsed === null ? [] : [parsed];
      })
    : [];
  if (fields.length === 0) return null;
  if (
    (record.mode === "search_v2" || record.mode === "search_v3" || record.mode === "search_v4") &&
    (!Array.isArray(record.indexFields) ||
      fields.length !== record.indexFields.length ||
      new Set(fields.map((entry) => entry.name)).size !== fields.length)
  )
    return null;
  return {
    mode: record.mode as FicheRetrievalConfig["mode"],
    indexFields: fields,
    maxCandidates: positive(record.maxCandidates, DEFAULT_RETRIEVAL_MAX_CANDIDATES, 40),
    maxResults: positive(record.maxResults, DEFAULT_RETRIEVAL_MAX_RESULTS, 50),
    ...(record.fallback === "index" || record.fallback === "title"
      ? { fallback: record.fallback }
      : {}),
    ...(record.mode === "search_v2" || record.mode === "search_v3" || record.mode === "search_v4"
      ? {
          plannerMaxTokens: normalizeSearchV2PlannerMaxTokens(record.plannerMaxTokens),
          plannerTimeoutMs: normalizeSearchV2PlannerTimeoutMs(record.plannerTimeoutMs),
        }
      : {}),
  };
}

/** Same supported field types as the native retrieval settings write path.
 * Keep this separate from V2/V3/V4 runtime validation. */
export function unsupportedRetrievalFieldsForPersistence(
  retrieval: FicheRetrievalConfig,
  fields: readonly FicheCollecte["fields"][number][],
): FicheIndexField[] {
  const indexable = new Set(
    fields
      .filter((field) =>
        retrieval.mode === "search_v2"
          ? isSearchFieldType(field.type)
          : isIndexableFicheField(field.type),
      )
      .map((field) => field.name),
  );
  return retrieval.indexFields.filter((field) => !indexable.has(field.name));
}

export function searchV2FieldsValid(
  retrieval: FicheRetrievalConfig,
  fields: FicheCollecte["fields"],
): boolean {
  return (
    (retrieval.mode !== "search_v2" &&
      retrieval.mode !== "search_v3" &&
      retrieval.mode !== "search_v4") ||
    retrieval.indexFields.every((index) => {
      const matches = fields.filter((field) => field.name === index.name);
      return matches.length === 1 && isSearchFieldType(matches[0]?.type ?? "");
    })
  );
}

/** Le modèle déclare sa stratégie ; à défaut, seules ses capacités d'indexation comptent.
 * Le filtrage des champs configurés et des politiques reste à la charge du runtime.
 */
export function resolveModelRetrieval(
  model: Pick<FicheCollecte, "fields" | "retrieval">,
): FicheRetrievalConfig {
  const parsed = parseRetrieval(model.retrieval);
  if (parsed !== null) return parsed;
  if (
    model.retrieval?.mode === "search_v2" ||
    model.retrieval?.mode === "search_v3" ||
    model.retrieval?.mode === "search_v4"
  ) {
    return { mode: model.retrieval.mode, indexFields: [] };
  }
  if (model.retrieval != null && !FICHE_RETRIEVAL_MODES.includes(model.retrieval.mode)) {
    throw new Error("unsupported_retrieval_mode");
  }
  return defaultModelRetrieval(model.fields);
}
