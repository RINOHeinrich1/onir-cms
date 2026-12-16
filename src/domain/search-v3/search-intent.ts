import type { SearchCatalog } from "@/domain/search-v2/search-catalog";
import type { SearchErrorCode } from "@/domain/search-v2/search-errors";
import type { SearchCondition } from "@/domain/search-v2/search-plan";
import {
  validateSearchFilters,
  validateSearchFiltersDetailed,
} from "@/domain/search-v2/search-plan-validator";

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
  conditionIndex?: number;
  message?: string;
  expected?: string;
  received?: string;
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
  const fail = (
    code: SearchErrorCode,
    message?: string,
    expected?: string,
    received?: string,
  ): SearchV3Validation => ({
    ok: false,
    errors: [
      {
        code,
        section: "plan",
        ...(message === undefined ? {} : { message }),
        ...(expected === undefined ? {} : { expected }),
        ...(received === undefined ? {} : { received }),
      },
    ],
  });
  if (typeof json !== "string")
    return fail(
      "INVALID_JSON",
      "La réponse doit être un texte JSON valide.",
      "JSON strict",
      typeof json,
    );
  if (
    json.length > SEARCH_V3_LIMITS.intentBytes ||
    new TextEncoder().encode(json).length > SEARCH_V3_LIMITS.intentBytes
  )
    return fail(
      "PLAN_TOO_COMPLEX",
      `Intention trop volumineuse (max ${SEARCH_V3_LIMITS.intentBytes} octets).`,
      `JSON <= ${SEARCH_V3_LIMITS.intentBytes} octets`,
      `${new TextEncoder().encode(json).length} octets`,
    );
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail(
      "INVALID_JSON",
      "La réponse n'est pas un JSON syntaxiquement valide.",
      'objet JSON strict {"version":1,"filters":[],"keywords":[]}',
      "JSON invalide",
    );
  }
  if (
    !object(raw) ||
    !(
      closed(raw, ["version", "filters", "keywords"]) ||
      (closed(raw, ["version", "filters", "keywords", "listAll"]) && raw.listAll === true)
    ) ||
    raw.version !== 1
  )
    return fail(
      "INVALID_PLAN",
      "Forme de l'intention invalide : clés autorisées exactement version, filters, keywords (listAll:true uniquement seul).",
      '{"version":1,"filters":[...],"keywords":[...]}',
      object(raw) ? Object.keys(raw).join(", ") || "aucune clé" : typeof raw,
    );
  const listAll = raw.listAll === true;
  if (!Array.isArray(raw.keywords) || raw.keywords.length > SEARCH_V3_LIMITS.keywords)
    return fail(
      Array.isArray(raw.keywords) && raw.keywords.length > SEARCH_V3_LIMITS.keywords
        ? "PLAN_TOO_COMPLEX"
        : "INVALID_PLAN",
      "keywords doit être un tableau (éventuellement vide pour un filtre seul).",
      `tableau de 0 à ${SEARCH_V3_LIMITS.keywords} mots-clés`,
      Array.isArray(raw.keywords) ? `tableau de ${raw.keywords.length}` : typeof raw.keywords,
    );
  if (!Array.isArray(raw.filters))
    return fail(
      "INVALID_PLAN",
      "filters doit être un tableau (éventuellement vide).",
      "tableau de filtres (max 12)",
      typeof raw.filters,
    );
  const checkedFilters = validateSearchFiltersDetailed(raw.filters, catalog);
  if (checkedFilters.errors.length) {
    return {
      ok: false,
      errors: checkedFilters.errors.map((e) => ({
        code: e.code,
        section: "filters" as const,
        ...(e.conditionIndex === undefined ? {} : { conditionIndex: e.conditionIndex }),
        message: e.message,
        ...(e.expected === undefined ? {} : { expected: e.expected }),
        ...(e.received === undefined ? {} : { received: e.received }),
      })),
    };
  }
  if (listAll && (raw.keywords.length > 0 || checkedFilters.filters.length > 0)) {
    return fail(
      "INVALID_PLAN",
      "listAll:true exige filters:[] et keywords:[].",
      '{"version":1,"filters":[],"keywords":[],"listAll":true}',
      `filters=${checkedFilters.filters.length}, keywords=${raw.keywords.length}`,
    );
  }
  if (!listAll && raw.keywords.length === 0 && checkedFilters.filters.length === 0) {
    return fail(
      "INVALID_PLAN",
      "Intention vide : fournis au moins un filtre, au moins un mot-clé, ou listAll:true pour une liste complète.",
      "filters non vide OU keywords non vide OU listAll:true",
      "filters=[], keywords=[]",
    );
  }
  const errors: SearchV3Error[] = [];
  const keywords: SearchV3Keyword[] = [];
  raw.keywords.forEach((entry, index) => {
    if (
      !object(entry) ||
      !closed(entry, ["text", "fields", "synonyms"]) ||
      !boundedTerm(entry.text)
    ) {
      errors.push({
        code: "INVALID_KEYWORD",
        section: "keywords",
        index,
        message:
          'Chaque keyword doit être un objet {"text":"...","fields":["f1"],"synonyms":["..."]} avec un text non vide.',
        expected: '{"text":"...","fields":["f1"],"synonyms":["..."]}',
        received: object(entry) ? Object.keys(entry).join(", ") || "aucune clé" : typeof entry,
      });
      return;
    }
    if (
      !Array.isArray(entry.fields) ||
      entry.fields.length === 0 ||
      entry.fields.length > SEARCH_V3_LIMITS.fieldsPerKeyword ||
      !entry.fields.every((f) => typeof f === "string")
    ) {
      errors.push({
        code: "INVALID_KEYWORD",
        section: "keywords",
        index,
        message:
          "keyword.fields doit être un tableau non vide d'alias du catalogue (jamais le nom réel du champ).",
        expected: `1 à ${SEARCH_V3_LIMITS.fieldsPerKeyword} alias du catalogue`,
        received: Array.isArray(entry.fields)
          ? `tableau de ${entry.fields.length}`
          : typeof entry.fields,
      });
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
      errors.push({
        code: "INVALID_KEYWORD",
        section: "keywords",
        index,
        message: `keyword.synonyms doit être un tableau de 0 à ${SEARCH_V3_LIMITS.synonyms} chaînes non vides (max ${SEARCH_V3_LIMITS.keywordChars} caractères).`,
        expected: "tableau de synonymes textuels",
        received: Array.isArray(entry.synonyms)
          ? `tableau de ${entry.synonyms.length}`
          : typeof entry.synonyms,
      });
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
        errors.push({
          code: "INVALID_SELECT_OPTION",
          section: "keywords",
          index,
          message:
            "Pour un champ select, keyword.text et keyword.synonyms doivent être des valeurs exactes des options du champ.",
          expected: `options exactes : ${field.options.join(", ")}`,
          received: [String(entry.text), ...(entry.synonyms as string[])].join(", "),
        });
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
