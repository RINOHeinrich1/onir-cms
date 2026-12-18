import type { SearchCatalog } from "./search-catalog";
import type { SearchErrorCode, SearchPlanError } from "./search-errors";
import {
  SEARCH_FUZZY_MIN_LENGTH,
  SEARCH_MATCH_MODES,
  SEARCH_V2_LIMITS,
  type SearchMatchMode,
  type SearchOperator,
} from "./search-operators";
import type {
  SearchCondition,
  SearchScalar,
  SearchStrategy,
  ValidatedSearchPlan,
} from "./search-plan";

export type SearchPlanValidation =
  | { ok: true; plan: ValidatedSearchPlan; errors: readonly SearchPlanError[] }
  | { ok: false; errors: readonly SearchPlanError[] };

type JsonObject = Record<string, unknown>;
type ConditionFailure = {
  code: SearchErrorCode;
  message: string;
  expected?: string;
  received?: string;
};
type ConditionResult = { value: SearchCondition } | ConditionFailure;
export type DetailedSearchPlanError = Readonly<{
  code: SearchErrorCode;
  section: "filters";
  conditionIndex?: number;
  message: string;
  expected?: string;
  received?: string;
}>;
const limits = SEARCH_V2_LIMITS;
const validationCatalogs = new WeakMap<ValidatedSearchPlan, SearchCatalog>();

/** Le compilateur doit utiliser le même catalogue serveur immuable que le validateur.
 * Un plan désérialisé ou validé pour un autre catalogue doit être revalidé.
 */
export function isValidatedForCatalog(plan: ValidatedSearchPlan, catalog: SearchCatalog): boolean {
  return validationCatalogs.get(plan) === catalog;
}

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function closed(value: JsonObject, keys: readonly string[]): boolean {
  return (
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}

function boundedText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= limits.termCharacters &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

function boundedIsoDateTime(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return false;
  return !Number.isNaN(Date.parse(value));
}

function boundedIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return (
    !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
}

function boundedNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= limits.maxAbsoluteNumber
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalScalars(values: readonly SearchScalar[]): readonly SearchScalar[] {
  return Object.freeze(
    [...new Set(values)].sort((a, b) => compareText(JSON.stringify(a), JSON.stringify(b))),
  );
}

/** Mot simple ou phrase littérale ; aucune modification implicite du mode. */
function compatibleTerm(mode: SearchMatchMode, term: string): boolean {
  if (mode === "prefix" || mode === "whole_word") {
    return /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*$/u.test(term);
  }
  if (mode === "phrase") {
    return /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*(?: +[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*)*$/u.test(term);
  }
  if (mode === "fuzzy") {
    return [...term].length >= SEARCH_FUZZY_MIN_LENGTH && /^[\p{L}\p{N}\p{M}_]+$/u.test(term);
  }
  return true;
}

function failure(
  code: SearchErrorCode,
  message: string,
  expected?: string,
  received?: string,
): ConditionFailure {
  return {
    code,
    message,
    ...(expected === undefined ? {} : { expected }),
    ...(received === undefined ? {} : { received }),
  };
}

function receivedKeys(raw: JsonObject): string {
  const keys = Object.keys(raw);
  return keys.length ? keys.join(", ") : "aucune clé";
}

function keyMismatch(
  raw: JsonObject,
  expectedKeys: readonly string[],
  op: string,
): ConditionFailure | null {
  const received = Object.keys(raw);
  const expected = [...expectedKeys];
  const missing = expected.filter((key) => !Object.hasOwn(raw, key));
  const unknown = received.filter((key) => !expected.includes(key));
  if (missing.length === 0 && unknown.length === 0) return null;
  const hints: string[] = [];
  if (unknown.includes("operator"))
    hints.push("La clé 'operator' est invalide : renomme-la en 'op'.");
  if (unknown.includes("alias")) hints.push("La clé 'alias' est invalide : renomme-la en 'field'.");
  if (unknown.includes("fieldName"))
    hints.push("La clé 'fieldName' est invalide : utilise 'field'.");
  const parts = [
    `Clés invalides pour l'opérateur '${op}'.`,
    ...(missing.length ? [`Clés manquantes : ${missing.join(", ")}.`] : []),
    ...(unknown.length ? [`Clés inconnues : ${unknown.join(", ")}.`] : []),
    ...hints,
  ];
  return failure(
    "INVALID_PLAN",
    parts.join(" "),
    expected.map((key) => `"${key}"`).join(", "),
    received.length ? received.join(", ") : "aucune clé",
  );
}

function condition(raw: unknown, catalog: SearchCatalog): ConditionResult {
  if (!object(raw)) {
    return failure(
      "INVALID_PLAN",
      "Un filtre doit être un objet JSON avec 'field' (alias du catalogue) et 'op' (opérateur).",
      'objet JSON {"field":"<alias>","op":"<opérateur>",...}',
      Array.isArray(raw) ? "tableau" : raw === null ? "null" : typeof raw,
    );
  }
  if (typeof raw.field !== "string" || typeof raw.op !== "string") {
    const parts = ["Le filtre doit contenir 'field' (alias du catalogue) et 'op' (opérateur)."];
    if (Object.hasOwn(raw, "operator"))
      parts.push("La clé 'operator' est invalide : renomme-la en 'op'.");
    if (Object.hasOwn(raw, "alias"))
      parts.push("La clé 'alias' est invalide : renomme-la en 'field'.");
    if (typeof raw.field !== "string")
      parts.push(
        "'field' doit être une chaîne égale à un alias du catalogue (ex: \"f3\"), jamais un nom de champ.",
      );
    if (typeof raw.op !== "string") parts.push("'op' doit être une chaîne (ex: \"lt\").");
    return failure(
      "INVALID_PLAN",
      parts.join(" "),
      '"field" (alias), "op" (opérateur)',
      receivedKeys(raw),
    );
  }
  const field = catalog.find((entry) => entry.alias === raw.field);
  if (!field) {
    return failure(
      "UNKNOWN_FIELD",
      `Champ '${raw.field}' inconnu : 'field' doit être un alias du catalogue, pas un libellé ni un nom réel.`,
      `alias du catalogue : ${catalog.map((entry) => entry.alias).join(", ")}`,
      raw.field,
    );
  }
  if (!field.operators.includes(raw.op as SearchOperator)) {
    return failure(
      "UNSUPPORTED_OPERATOR",
      `Opérateur '${raw.op}' non supporté pour le champ '${field.alias}'.`,
      `op parmi : ${field.operators.join(", ")}`,
      raw.op,
    );
  }
  const base = { field: field.alias };
  const isNumber = field.type === "number";
  const isDate = field.type === "date";
  const isDateTime = field.type === "datetime";
  const scalar = isNumber
    ? boundedNumber
    : isDate
      ? boundedIsoDate
      : isDateTime
        ? boundedIsoDateTime
        : boundedText;
  const scalarExpected = isNumber
    ? "value nombre JSON (ex: 100000), jamais une chaîne"
    : isDate
      ? "value date ISO YYYY-MM-DD"
      : isDateTime
        ? "value datetime ISO 8601"
        : `value chaîne non vide (max ${limits.termCharacters} caractères)`;
  const invalidScalar = (value: unknown) =>
    failure(
      "INVALID_VALUE",
      isNumber
        ? "Pour un champ number, 'value' doit être un nombre JSON (ex: 100000), pas une chaîne ni un booléen."
        : isDate
          ? "Pour un champ date, 'value' doit être une date ISO YYYY-MM-DD."
          : "Pour un champ texte, 'value' doit être une chaîne non vide.",
      scalarExpected,
      typeof value,
    );
  switch (raw.op) {
    case "exists": {
      const keys = keyMismatch(raw, ["field", "op"], "exists");
      if (keys) return keys;
      return { value: Object.freeze({ ...base, op: "exists" }) };
    }
    case "eq": {
      const keys = keyMismatch(raw, ["field", "op", "value"], "eq");
      if (keys) return keys;
      if (!scalar(raw.value)) return invalidScalar(raw.value);
      return { value: Object.freeze({ ...base, op: "eq", value: raw.value }) };
    }
    case "in": {
      const keys = keyMismatch(raw, ["field", "op", "values"], "in");
      if (keys) return keys;
      if (!Array.isArray(raw.values) || raw.values.length === 0 || !raw.values.every(scalar)) {
        return failure(
          "INVALID_VALUE",
          "L'opérateur 'in' attend 'values': un tableau non vide de nombres JSON (champ number) ou de chaînes non vides.",
          "values: tableau non vide",
          Array.isArray(raw.values) ? `tableau de ${raw.values.length}` : typeof raw.values,
        );
      }
      if (raw.values.length > limits.terms) {
        return failure(
          "PLAN_TOO_COMPLEX",
          `Trop de valeurs pour 'in' (max ${limits.terms}).`,
          `max ${limits.terms}`,
        );
      }
      return { value: Object.freeze({ ...base, op: "in", values: canonicalScalars(raw.values) }) };
    }
    case "match": {
      const keys = keyMismatch(raw, ["field", "op", "mode", "terms"], "match");
      if (keys) return keys;
      if (!SEARCH_MATCH_MODES.includes(raw.mode as SearchMatchMode)) {
        return failure(
          "INVALID_VALUE",
          "Mode de 'match' invalide.",
          `mode parmi : ${SEARCH_MATCH_MODES.join(", ")}`,
          typeof raw.mode === "string" ? raw.mode : typeof raw.mode,
        );
      }
      const mode = raw.mode as SearchMatchMode;
      if (
        mode === "fuzzy" &&
        field.type !== "text" &&
        field.type !== "textarea" &&
        field.type !== "multi"
      ) {
        return failure(
          "UNSUPPORTED_OPERATOR",
          "Le mode 'fuzzy' n'est autorisé que pour les champs text, textarea ou multi.",
          "mode != fuzzy pour ce type de champ",
          mode,
        );
      }
      if (!Array.isArray(raw.terms) || raw.terms.length === 0 || !raw.terms.every(boundedText)) {
        return failure(
          "INVALID_VALUE",
          "L'opérateur 'match' attend 'terms': un tableau non vide de chaînes non vides.",
          "terms: tableau non vide de chaînes",
          Array.isArray(raw.terms) ? `tableau de ${raw.terms.length}` : typeof raw.terms,
        );
      }
      if (raw.terms.length > limits.terms) {
        return failure(
          "PLAN_TOO_COMPLEX",
          `Trop de termes pour 'match' (max ${limits.terms}).`,
          `max ${limits.terms}`,
        );
      }
      if (!raw.terms.every((term) => compatibleTerm(mode, term))) {
        return failure(
          "INVALID_PATTERN",
          `Terme incompatible avec le mode '${mode}'.`,
          `termes compatibles avec '${mode}'`,
          "terme non conforme",
        );
      }
      const terms = Object.freeze([...new Set(raw.terms)].sort(compareText));
      return { value: Object.freeze({ ...base, op: "match", mode, terms }) };
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const keys = keyMismatch(raw, ["field", "op", "value"], raw.op);
      if (keys) return keys;
      if (!scalar(raw.value)) {
        return failure(
          "INVALID_VALUE",
          isNumber
            ? `Pour l'opérateur '${raw.op}', 'value' doit être un nombre JSON (ex: 100000), pas une chaîne.`
            : isDate
              ? `Pour l'opérateur '${raw.op}', 'value' doit être une date ISO YYYY-MM-DD.`
              : `Pour l'opérateur '${raw.op}', 'value' doit être une chaîne non vide.`,
          scalarExpected,
          typeof raw.value,
        );
      }
      return { value: Object.freeze({ ...base, op: raw.op, value: raw.value }) };
    }
    case "between": {
      const keys = keyMismatch(raw, ["field", "op", "min", "max"], "between");
      if (keys) return keys;
      if (!scalar(raw.min) || !scalar(raw.max) || String(raw.min) > String(raw.max)) {
        return failure(
          "INVALID_VALUE",
          isDate
            ? "L'opérateur 'between' attend 'min' et 'max' comme dates ISO YYYY-MM-DD avec min <= max."
            : "L'opérateur 'between' attend 'min' et 'max' comme nombres JSON avec min <= max.",
          isDate
            ? "min et max: dates ISO YYYY-MM-DD, min <= max"
            : "min et max: nombres JSON, min <= max",
          `min=${typeof raw.min}, max=${typeof raw.max}`,
        );
      }
      return { value: Object.freeze({ ...base, op: "between", min: raw.min, max: raw.max }) };
    }
    default:
      return failure(
        "UNSUPPORTED_OPERATOR",
        `Opérateur '${raw.op}' inconnu.`,
        field.operators.join(", "),
        raw.op,
      );
  }
}

function canonicalConditions(conditions: readonly SearchCondition[]): readonly SearchCondition[] {
  const byKey = new Map(conditions.map((item) => [JSON.stringify(item), item]));
  return Object.freeze(
    [...byKey.keys()].sort(compareText).map((key) => byKey.get(key) as SearchCondition),
  );
}

export function searchFilterKey(filters: readonly SearchCondition[]): string {
  return JSON.stringify(canonicalConditions(filters));
}

function strategyKey(strategy: SearchStrategy): string {
  return "all" in strategy ? searchFilterKey(strategy.all) : "filter_only";
}

function conditions(
  raw: readonly unknown[],
  catalog: SearchCatalog,
  section: "filters" | "strategies",
  index?: number,
): { values: SearchCondition[]; errors: SearchPlanError[] } {
  const values: SearchCondition[] = [];
  const errors: SearchPlanError[] = [];
  raw.forEach((entry, conditionIndex) => {
    const result = condition(entry, catalog);
    if ("value" in result) values.push(result.value);
    else
      errors.push({
        code: result.code,
        section,
        ...(index !== undefined ? { index } : {}),
        conditionIndex,
      });
  });
  return { values, errors };
}

function conditionsDetailed(
  raw: readonly unknown[],
  catalog: SearchCatalog,
): { values: SearchCondition[]; errors: DetailedSearchPlanError[] } {
  const values: SearchCondition[] = [];
  const errors: DetailedSearchPlanError[] = [];
  raw.forEach((entry, conditionIndex) => {
    const result = condition(entry, catalog);
    if ("value" in result) values.push(result.value);
    else {
      errors.push({
        code: result.code,
        section: "filters",
        conditionIndex,
        message: result.message,
        ...(result.expected === undefined ? {} : { expected: result.expected }),
        ...(result.received === undefined ? {} : { received: result.received }),
      });
    }
  });
  return { values, errors };
}

/** Frontière JSON : pas de traversal récursif, seulement les niveaux du contrat.
 * Toute structure inattendue est refusée, y compris les clés prototype.
 * Une erreur de filtre ou d'identité de stratégie interdit toute exécution.
 */

/** Validation des filtres seuls (réutilisée par Search V3). */
export function validateSearchFilters(
  raw: readonly unknown[],
  catalog: SearchCatalog,
): { filters: readonly SearchCondition[]; errors: SearchPlanError[] } {
  if (raw.length > limits.filters) {
    return { filters: [], errors: [{ code: "PLAN_TOO_COMPLEX", section: "filters" }] };
  }
  const global = conditions(raw, catalog, "filters");
  return { filters: canonicalConditions(global.values), errors: global.errors };
}

/** Variante V3 : conserve la cause syntaxique exacte pour la réparation IA. */
export function validateSearchFiltersDetailed(
  raw: readonly unknown[],
  catalog: SearchCatalog,
): { filters: readonly SearchCondition[]; errors: DetailedSearchPlanError[] } {
  if (raw.length > limits.filters) {
    return {
      filters: [],
      errors: [
        {
          code: "PLAN_TOO_COMPLEX",
          section: "filters",
          message: `Trop de filtres (maximum ${limits.filters}).`,
          expected: `au plus ${limits.filters} filtres`,
          received: String(raw.length),
        },
      ],
    };
  }
  const global = conditionsDetailed(raw, catalog);
  return { filters: canonicalConditions(global.values), errors: global.errors };
}

export function validateSearchPlan(
  json: string,
  catalog: SearchCatalog,
  onFilters?: (
    filters: readonly SearchCondition[],
    complete: boolean,
    invalidCount: number,
  ) => void,
): SearchPlanValidation {
  const fail = (code: SearchErrorCode): SearchPlanValidation => ({
    ok: false,
    errors: [{ code, section: "plan" }],
  });
  if (typeof json !== "string") return fail("INVALID_JSON");
  if (json.length > limits.planBytes || new TextEncoder().encode(json).length > limits.planBytes) {
    return fail("PLAN_TOO_COMPLEX");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail("INVALID_JSON");
  }
  // Capture valid mandatory filters even if another part of a bounded envelope
  // is invalid. The caller may lock them during the only repair.
  if (
    onFilters &&
    object(raw) &&
    Array.isArray(raw.filters) &&
    raw.filters.length <= limits.filters
  ) {
    const partial = conditions(raw.filters, catalog, "filters");
    onFilters(
      canonicalConditions(partial.values),
      partial.errors.length === 0,
      partial.errors.length,
    );
  }
  if (
    !object(raw) ||
    !closed(raw, ["version", "filters", "strategies"]) ||
    raw.version !== 1 ||
    !Array.isArray(raw.filters) ||
    !Array.isArray(raw.strategies) ||
    raw.strategies.length === 0 ||
    catalog.length === 0
  )
    return fail("INVALID_PLAN");
  if (raw.filters.length > limits.filters || raw.strategies.length > limits.strategies) {
    return fail("PLAN_TOO_COMPLEX");
  }
  const global = conditions(raw.filters, catalog, "filters");
  const filters = canonicalConditions(global.values);
  if (global.errors.length) return { ok: false, errors: global.errors };
  const ids = new Set<string>();
  for (const entry of raw.strategies) {
    if (!object(entry) || typeof entry.id !== "string" || !/^q[1-9][0-9]{0,2}$/.test(entry.id)) {
      return fail("INVALID_PLAN");
    }
    if (ids.has(entry.id)) return fail("DUPLICATE_STRATEGY_ID");
    ids.add(entry.id);
  }
  const errors: SearchPlanError[] = [];
  const unique = new Map<string, SearchStrategy>();
  raw.strategies.forEach((entry: JsonObject, index) => {
    const reject = (code: SearchErrorCode) => errors.push({ code, section: "strategies", index });
    if (entry.priority !== 1 && entry.priority !== 2 && entry.priority !== 3) {
      reject("INVALID_VALUE");
      return;
    }
    const base = { id: entry.id as string, priority: entry.priority as 1 | 2 | 3 };
    let strategy: SearchStrategy;
    if (
      closed(entry, ["id", "priority", "kind"]) &&
      entry.kind === "filter_only" &&
      filters.length > 0 &&
      ids.size === 1
    ) {
      strategy = Object.freeze({ ...base, kind: "filter_only" });
    } else if (
      closed(entry, ["id", "priority", "all"]) &&
      Array.isArray(entry.all) &&
      entry.all.length > 0
    ) {
      if (entry.all.length > limits.conditions) {
        reject("PLAN_TOO_COMPLEX");
        return;
      }
      const local = conditions(entry.all, catalog, "strategies", index);
      if (local.errors.length) {
        errors.push(...local.errors);
        return;
      }
      strategy = Object.freeze({ ...base, all: canonicalConditions(local.values) });
    } else {
      reject("INVALID_PLAN");
      return;
    }
    const key = strategyKey(strategy);
    const previous = unique.get(key);
    if (
      !previous ||
      strategy.priority > previous.priority ||
      (strategy.priority === previous.priority && strategy.id < previous.id)
    )
      unique.set(key, strategy);
  });
  if (!unique.size) return { ok: false, errors };
  const strategies = Object.freeze([...unique.values()].sort((a, b) => compareText(a.id, b.id)));
  const plan = Object.freeze({ version: 1, filters, strategies }) as ValidatedSearchPlan;
  validationCatalogs.set(plan, catalog);
  return { ok: true, plan, errors };
}
