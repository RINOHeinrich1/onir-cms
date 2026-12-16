import type { SearchCatalog } from "@/domain/search-v2/search-catalog";
import type { SearchErrorCode } from "@/domain/search-v2/search-errors";
import type { SearchCondition } from "@/domain/search-v2/search-plan";
import { validateSearchFilters } from "@/domain/search-v2/search-plan-validator";

export const SEARCH_V3_LIMITS = Object.freeze({
  keywords: 8,
  synonyms: 12,
  fieldsPerKeyword: 8,
  keywordChars: 160,
  intentBytes: 24 * 1024,
});

export type SearchV3Keyword = Readonly<{
  text: string;
  fields: readonly string[];
  synonyms: readonly string[];
}>;
export type ValidatedSearchV3Intent = Readonly<{
  version: 1;
  filters: readonly SearchCondition[];
  keywords: readonly SearchV3Keyword[];
  listAll?: true;
}>;
export type SearchV3Error = Readonly<{
  code: SearchErrorCode | "INVALID_SELECT_OPTION" | "INVALID_KEYWORD" | "UNKNOWN_KEYWORD_FIELD";
  section: "plan" | "filters" | "keywords";
  index?: number;
}>;
export type SearchV3Validation =
  | { ok: true; intent: ValidatedSearchV3Intent; errors: readonly SearchV3Error[] }
  | { ok: false; errors: readonly SearchV3Error[] };

const validatedCatalogs = new WeakMap<ValidatedSearchV3Intent, SearchCatalog>();
export function isValidatedV3ForCatalog(
  intent: ValidatedSearchV3Intent,
  catalog: SearchCatalog,
): boolean {
  return validatedCatalogs.get(intent) === catalog;
}

function object(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function closed(v: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
}
function boundedTerm(v: unknown): v is string {
  return (
    typeof v === "string" &&
    v.trim().length > 0 &&
    v.length <= SEARCH_V3_LIMITS.keywordChars &&
    !/[\p{Cc}\p{Cs}]/u.test(v)
  );
}
function normalize(v: string): string {
  return v.trim().toLowerCase();
}

export function validateSearchV3Intent(json: string, catalog: SearchCatalog): SearchV3Validation {
  const fail = (code: SearchErrorCode): SearchV3Validation => ({
    ok: false,
    errors: [{ code, section: "plan" }],
  });
  if (typeof json !== "string") return fail("INVALID_JSON");
  if (
    json.length > SEARCH_V3_LIMITS.intentBytes ||
    new TextEncoder().encode(json).length > SEARCH_V3_LIMITS.intentBytes
  )
    return fail("PLAN_TOO_COMPLEX");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail("INVALID_JSON");
  }
  if (
    !object(raw) ||
    !(
      closed(raw, ["version", "filters", "keywords"]) ||
      (closed(raw, ["version", "filters", "keywords", "listAll"]) && raw.listAll === true)
    ) ||
    raw.version !== 1
  )
    return fail("INVALID_PLAN");
  const listAll = raw.listAll === true;
  if (!Array.isArray(raw.keywords) || raw.keywords.length > SEARCH_V3_LIMITS.keywords)
    return fail(
      Array.isArray(raw.keywords) && raw.keywords.length > SEARCH_V3_LIMITS.keywords
        ? "PLAN_TOO_COMPLEX"
        : "INVALID_PLAN",
    );
  if (!Array.isArray(raw.filters)) return fail("INVALID_PLAN");
  const checkedFilters = validateSearchFilters(raw.filters, catalog);
  if (checkedFilters.errors.length) {
    return {
      ok: false,
      errors: checkedFilters.errors.map((e) => ({ ...e, section: "filters" as const })),
    };
  }
  if (listAll && (raw.keywords.length > 0 || checkedFilters.filters.length > 0)) {
    return fail("INVALID_PLAN");
  }
  if (!listAll && raw.keywords.length === 0 && checkedFilters.filters.length === 0) {
    return fail("INVALID_PLAN");
  }
  const errors: SearchV3Error[] = [];
  const keywords: SearchV3Keyword[] = [];
  raw.keywords.forEach((entry, index) => {
    if (
      !object(entry) ||
      !closed(entry, ["text", "fields", "synonyms"]) ||
      !boundedTerm(entry.text)
    ) {
      errors.push({ code: "INVALID_KEYWORD", section: "keywords", index });
      return;
    }
    if (
      !Array.isArray(entry.fields) ||
      entry.fields.length === 0 ||
      entry.fields.length > SEARCH_V3_LIMITS.fieldsPerKeyword ||
      !entry.fields.every((f) => typeof f === "string")
    ) {
      errors.push({ code: "INVALID_KEYWORD", section: "keywords", index });
      return;
    }
    const aliases = [...new Set(entry.fields as string[])];
    const targetFields = aliases.map((alias) => catalog.find((field) => field.alias === alias));
    if (targetFields.some((field) => field === undefined || field.type === "number")) {
      errors.push({ code: "UNKNOWN_KEYWORD_FIELD", section: "keywords", index });
      return;
    }
    if (
      !Array.isArray(entry.synonyms) ||
      entry.synonyms.length > SEARCH_V3_LIMITS.synonyms ||
      !entry.synonyms.every((s) => boundedTerm(s))
    ) {
      errors.push({ code: "INVALID_KEYWORD", section: "keywords", index });
      return;
    }
    const selectedFields = targetFields.filter(
      (field): field is NonNullable<typeof field> => field !== undefined,
    );
    for (const field of selectedFields) {
      if (field.type !== "select" || field.options === undefined) continue;
      const available = new Set(field.options.map(normalize));
      const proposed = [String(entry.text), ...(entry.synonyms as string[])].map((v) =>
        normalize(v),
      );
      if (!proposed.every((value) => available.has(value))) {
        errors.push({ code: "INVALID_SELECT_OPTION", section: "keywords", index });
        return;
      }
    }
    keywords.push(
      Object.freeze({
        text: (entry.text as string).trim(),
        fields: Object.freeze(aliases),
        synonyms: Object.freeze(
          [...new Set((entry.synonyms as string[]).map((s) => s.trim()))].filter(
            (s) => normalize(s) !== normalize(String(entry.text)),
          ),
        ),
      }),
    );
  });
  if (errors.length) {
    return { ok: false, errors };
  }
  const intent = Object.freeze({
    version: 1 as const,
    filters: Object.freeze(checkedFilters.filters),
    keywords: Object.freeze(keywords),
    ...(listAll ? { listAll: true as const } : {}),
  });
  validatedCatalogs.set(intent, catalog);
  return { ok: true, intent, errors: [] };
}
