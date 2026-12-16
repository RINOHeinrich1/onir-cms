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
type ConditionResult = { value: SearchCondition } | { code: SearchErrorCode };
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

function condition(raw: unknown, catalog: SearchCatalog): ConditionResult {
  if (!object(raw) || typeof raw.field !== "string" || typeof raw.op !== "string") {
    return { code: "INVALID_PLAN" };
  }
  const field = catalog.find((entry) => entry.alias === raw.field);
  if (!field) return { code: "UNKNOWN_FIELD" };
  if (!field.operators.includes(raw.op as SearchOperator)) return { code: "UNSUPPORTED_OPERATOR" };
  const base = { field: field.alias };
  const scalar = field.type === "number" ? boundedNumber : boundedText;
  switch (raw.op) {
    case "exists":
      if (!closed(raw, ["field", "op"])) return { code: "INVALID_PLAN" };
      return { value: Object.freeze({ ...base, op: "exists" }) };
    case "eq":
      if (!closed(raw, ["field", "op", "value"])) return { code: "INVALID_PLAN" };
      if (!scalar(raw.value)) return { code: "INVALID_VALUE" };
      return { value: Object.freeze({ ...base, op: "eq", value: raw.value }) };
    case "in": {
      if (!closed(raw, ["field", "op", "values"])) return { code: "INVALID_PLAN" };
      if (!Array.isArray(raw.values) || raw.values.length === 0 || !raw.values.every(scalar)) {
        return { code: "INVALID_VALUE" };
      }
      if (raw.values.length > limits.terms) return { code: "PLAN_TOO_COMPLEX" };
      return { value: Object.freeze({ ...base, op: "in", values: canonicalScalars(raw.values) }) };
    }
    case "match": {
      if (!closed(raw, ["field", "op", "mode", "terms"])) return { code: "INVALID_PLAN" };
      if (!SEARCH_MATCH_MODES.includes(raw.mode as SearchMatchMode))
        return { code: "INVALID_VALUE" };
      const mode = raw.mode as SearchMatchMode;
      if (
        mode === "fuzzy" &&
        field.type !== "text" &&
        field.type !== "textarea" &&
        field.type !== "multi"
      ) {
        return { code: "UNSUPPORTED_OPERATOR" };
      }
      if (!Array.isArray(raw.terms) || raw.terms.length === 0 || !raw.terms.every(boundedText)) {
        return { code: "INVALID_VALUE" };
      }
      if (raw.terms.length > limits.terms) return { code: "PLAN_TOO_COMPLEX" };
      if (!raw.terms.every((term) => compatibleTerm(mode, term)))
        return { code: "INVALID_PATTERN" };
      const terms = Object.freeze([...new Set(raw.terms)].sort(compareText));
      return { value: Object.freeze({ ...base, op: "match", mode, terms }) };
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (!closed(raw, ["field", "op", "value"])) return { code: "INVALID_PLAN" };
      if (!boundedNumber(raw.value)) return { code: "INVALID_VALUE" };
      return { value: Object.freeze({ ...base, op: raw.op, value: raw.value }) };
    case "between":
      if (!closed(raw, ["field", "op", "min", "max"])) return { code: "INVALID_PLAN" };
      if (!boundedNumber(raw.min) || !boundedNumber(raw.max) || raw.min > raw.max) {
        return { code: "INVALID_VALUE" };
      }
      return { value: Object.freeze({ ...base, op: "between", min: raw.min, max: raw.max }) };
    default:
      return { code: "UNSUPPORTED_OPERATOR" };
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
