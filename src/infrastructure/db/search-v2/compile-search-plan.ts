import {
  isBuiltSearchCatalog,
  type SearchCatalog,
  type SearchScope,
} from "@/domain/search-v2/search-catalog";
import type { SearchPlanError } from "@/domain/search-v2/search-errors";
import { SEARCH_V2_LIMITS, searchFuzzyMaxDistance } from "@/domain/search-v2/search-operators";
import type {
  SearchCondition,
  SearchStrategy,
  ValidatedSearchPlan,
} from "@/domain/search-v2/search-plan";
import { isValidatedForCatalog } from "@/domain/search-v2/search-plan-validator";
import {
  isValidatedV3ForCatalog,
  type ValidatedSearchV3Intent,
} from "@/domain/search-v3/search-intent";
import {
  isValidatedV4ForCatalog,
  type ValidatedSearchV4Intent,
} from "@/domain/search-v4/search-intent";
import { FICHE_RUNTIME_SCOPE_SQL } from "@/infrastructure/db/fiche-runtime-scope";
import { buildSearchTextPattern } from "./build-text-pattern";

export type SearchSqlMode = "combined" | "separate";
export type CompiledSearchQuery = Readonly<{
  text: string;
  values: readonly unknown[];
  /** Local metadata only; never a SQL identifier. */
  strategyId?: string;
}>;
export type SearchCompilation =
  | { ok: true; mode: SearchSqlMode; queries: readonly CompiledSearchQuery[] }
  | { ok: false; errors: readonly SearchPlanError[] };

// B2 must resolve the effective authorization (including channel/session and
// field policy) BEFORE calling this compiler, and verify it again at hydration.
// These fixed predicates add defense in depth, not a substitute for that guard.
const SCOPED_FROM = `FROM fiches
  JOIN fiche_collectes m ON m.id = fiches.fiche_collecte_id
 WHERE fiches.organization_id = $1
   AND m.organization_id = fiches.organization_id
   AND m.id = $3
   AND m.version = $5::integer
   AND fiches.archivee = false
   AND EXISTS (SELECT 1 FROM chat_links l WHERE l.id = $2 AND l.organization_id = $1)
   AND ${FICHE_RUNTIME_SCOPE_SQL}
   AND ($4::text[] IS NULL
        OR fiches.id::text = ANY($4::text[])
        OR fiches.legacy_id::text = ANY($4::text[]))`;

function fail(): SearchCompilation {
  return { ok: false, errors: [{ code: "COMPILATION_ERROR", section: "plan" }] };
}

function validScope(scope: SearchScope): boolean {
  // UUIDs are canonical DB identities; selection can also contain legacy IDs.
  const uuid = (id: unknown) =>
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  return (
    uuid(scope.organizationId) &&
    uuid(scope.linkId) &&
    uuid(scope.modelId) &&
    typeof scope.channelId === "string" &&
    scope.channelId.length > 0 &&
    Number.isInteger(scope.modelVersion) &&
    scope.modelVersion > 0 &&
    scope.modelVersion <= 2147483647 &&
    (scope.selection.mode === "all" ||
      (scope.selection.mode === "selected" &&
        Array.isArray(scope.selection.ids) &&
        scope.selection.ids.every(uuid)))
  );
}

/** Private allocator. Only internally constructed SQL fragments use these
 * placeholders; values, JSON field names, patterns, priorities and limits
 * remain separate. No externally supplied fragment is accepted.
 */
class Parameters {
  readonly values: unknown[];
  private readonly fields = new Map<string, string>();

  constructor(scope: SearchScope, limit: number) {
    this.values = [
      scope.organizationId,
      scope.linkId,
      scope.modelId,
      scope.selection.mode === "all" ? null : [...scope.selection.ids],
      scope.modelVersion,
      limit,
    ];
  }

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }

  field(name: string): string {
    const previous = this.fields.get(name);
    if (previous) return previous;
    const parameter = `${this.add(name)}::text`;
    this.fields.set(name, parameter);
    return parameter;
  }
}

function patternErrors(plan: ValidatedSearchPlan): SearchPlanError[] {
  const errors: SearchPlanError[] = [];
  const check = (
    conditions: readonly SearchCondition[],
    section: "filters" | "strategies",
    index?: number,
  ) => {
    conditions.forEach((condition, conditionIndex) => {
      if (
        condition.op === "match" &&
        condition.mode !== "fuzzy" &&
        buildSearchTextPattern(condition.mode, condition.terms) === null
      ) {
        errors.push({
          code: "INVALID_PATTERN",
          section,
          ...(index === undefined ? {} : { index }),
          conditionIndex,
        });
      }
    });
  };
  check(plan.filters, "filters");
  plan.strategies.forEach((strategy, index) => {
    if ("all" in strategy) check(strategy.all, "strategies", index);
  });
  return errors;
}

function compileFuzzyMatch(target: string, terms: readonly string[], params: Parameters): string {
  const alternatives = terms
    .map((term) => {
      const termParam = params.add(term);
      const distanceParam = params.add(searchFuzzyMaxDistance(term));
      return `levenshtein_less_equal(word, lower(${termParam}::text), ${distanceParam}::integer) <= ${distanceParam}::integer`;
    })
    .join(" OR ");
  return `EXISTS (SELECT 1 FROM regexp_split_to_table(lower(${target}), '[^[:alnum:]]+') AS word WHERE (${alternatives}))`;
}

function compileCondition(
  condition: SearchCondition,
  catalog: SearchCatalog,
  params: Parameters,
): string {
  const field = catalog.find((item) => item.alias === condition.field);
  if (!field) throw new Error("COMPILATION_ERROR");
  const key = params.field(field.name);
  const json = `(fiches.data -> ${key})`;
  const text = `(fiches.data ->> ${key})`;
  const numeric = field.type === "number";
  const isDate = field.type === "date";
  const isDateTime = field.type === "datetime";
  const isMulti = field.type === "multi";

  if (isMulti) {
    const safeArray = `CASE WHEN jsonb_typeof(${json}) = 'array' THEN ${json} ELSE '[]'::jsonb END`;
    const elem = "elem";
    switch (condition.op) {
      case "exists":
        return `(jsonb_typeof(${json}) = 'array' AND jsonb_array_length(${json}) > 0)`;
      case "eq":
        return `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${safeArray}) AS ${elem} WHERE NULLIF(${elem} COLLATE "C", '') = ${params.add(condition.value)}::text)`;
      case "in":
        return `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${safeArray}) AS ${elem} WHERE NULLIF(${elem} COLLATE "C", '') = ANY(${params.add([...condition.values])}::text[]))`;
      case "match": {
        if (condition.mode === "fuzzy") {
          return `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${safeArray}) AS ${elem} WHERE (${compileFuzzyMatch(elem, condition.terms, params)}))`;
        }
        const pattern = buildSearchTextPattern(condition.mode, condition.terms);
        if (pattern === null) throw new Error("COMPILATION_ERROR");
        return `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${safeArray}) AS ${elem} WHERE (${elem} COLLATE "default") ~* ${params.add(pattern)}::text)`;
      }
      default:
        throw new Error("COMPILATION_ERROR");
    }
  }

  // CASE rather than relying on the evaluation order of SQL AND conditions.
  // Objects, arrays, booleans and old stringified numbers never get coerced.
  const value = numeric
    ? `(CASE WHEN jsonb_typeof(${json}) = 'number' THEN ${text}::numeric ELSE NULL END)`
    : isDate
      ? `(CASE WHEN jsonb_typeof(${json}) = 'string' AND ${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN ${text}::date ELSE NULL END)`
      : `(CASE WHEN jsonb_typeof(${json}) = 'string' THEN NULLIF(${text} COLLATE "C", '') ELSE NULL END)`;
  const cast = numeric ? "numeric" : isDate ? "date" : "text";
  const exactValue = numeric || isDate ? value : `(${value} COLLATE "C")`;
  switch (condition.op) {
    case "exists":
      return `${value} IS NOT NULL`;
    case "eq":
      return `${exactValue} = ${params.add(condition.value)}::${cast}`;
    case "in":
      return `${exactValue} = ANY(${params.add([...condition.values])}::${cast}[])`;
    case "match": {
      if (condition.mode === "fuzzy") {
        return `(${compileFuzzyMatch(value, condition.terms, params)})`;
      }
      const pattern = buildSearchTextPattern(condition.mode, condition.terms);
      if (pattern === null) throw new Error("COMPILATION_ERROR");
      // Do not inherit the C collation used for exact comparisons: regex needs
      // the database's deterministic default collation for Unicode word/case rules.
      return `(${value} COLLATE "default") ~* ${params.add(pattern)}::text`;
    }
    case "gt":
      return `${value} > ${params.add(condition.value)}::${cast}`;
    case "gte":
      return `${value} >= ${params.add(condition.value)}::${cast}`;
    case "lt":
      return `${value} < ${params.add(condition.value)}::${cast}`;
    case "lte":
      return `${value} <= ${params.add(condition.value)}::${cast}`;
    case "between":
      return `${value} BETWEEN ${params.add(condition.min)}::${cast} AND ${params.add(condition.max)}::${cast}`;
    default:
      throw new Error("COMPILATION_ERROR");
  }
}

function compileAll(
  conditions: readonly SearchCondition[],
  catalog: SearchCatalog,
  params: Parameters,
): string {
  return conditions.length === 0
    ? "TRUE"
    : conditions
        .map((condition) => `(${compileCondition(condition, catalog, params)})`)
        .join(" AND ");
}

function compileStrategy(
  strategy: SearchStrategy,
  catalog: SearchCatalog,
  params: Parameters,
): string {
  return "all" in strategy ? compileAll(strategy.all, catalog, params) : "TRUE";
}

function compileCombined(
  plan: ValidatedSearchPlan,
  catalog: SearchCatalog,
  scope: SearchScope,
  limit: number,
): CompiledSearchQuery {
  const params = new Parameters(scope, limit);
  const filters = compileAll(plan.filters, catalog, params);
  const scores = plan.strategies.map(
    (strategy) =>
      `(CASE WHEN (${compileStrategy(strategy, catalog, params)}) THEN ${params.add(strategy.priority)}::integer ELSE 0 END)`,
  );
  // Only IDs and bounded integer scores leave the database. No promise of a
  // single scan: PostgreSQL can inline this CTE. B2/E will measure real plans.
  const text = `WITH scored AS (
 SELECT fiches.id AS record_id, ${scores.join(" + ")} AS score
 ${SCOPED_FROM}
   AND (${filters})
)
SELECT record_id, score FROM scored
 WHERE score > 0
 ORDER BY score DESC, record_id ASC
 LIMIT $6::integer`;
  return { text, values: params.values };
}

function compileSeparate(
  plan: ValidatedSearchPlan,
  catalog: SearchCatalog,
  scope: SearchScope,
  limit: number,
): CompiledSearchQuery[] {
  return plan.strategies.map((strategy) => {
    const params = new Parameters(scope, limit);
    const filters = compileAll(plan.filters, catalog, params);
    const predicate = compileStrategy(strategy, catalog, params);
    const priority = params.add(strategy.priority);
    // One binary hit per strategy; all hits in that branch have equal score.
    // Canonical ID breaks ties. Local truncation can lose globally strong hits;
    // combined is the reference, separate is experimental for B2/E.
    return {
      strategyId: strategy.id,
      text: `SELECT fiches.id AS record_id, ${priority}::integer AS score
 ${SCOPED_FROM}
   AND (${filters})
   AND (${predicate})
 ORDER BY score DESC, record_id ASC
 LIMIT $6::integer`,
      values: params.values,
    };
  });
}

/** Atomic compilation: if even one compiled pattern exceeds its budget, no
 * queries are returned. C may repair and revalidate, never silently drop it.
 * No execution, connection, transaction, timeout or retry belongs here.
 */
export function compileSearchPlan(
  input: Readonly<{
    plan: ValidatedSearchPlan;
    catalog: SearchCatalog;
    scope: SearchScope;
    maxCandidates: number;
    mode?: SearchSqlMode;
  }>,
): SearchCompilation {
  const { plan, catalog, scope, maxCandidates, mode = "combined" } = input;
  if (
    !isBuiltSearchCatalog(catalog) ||
    !isValidatedForCatalog(plan, catalog) ||
    !validScope(scope) ||
    !Number.isInteger(maxCandidates) ||
    maxCandidates < 1 ||
    maxCandidates > SEARCH_V2_LIMITS.maxCandidates ||
    (mode !== "combined" && mode !== "separate")
  )
    return fail();
  const errors = patternErrors(plan);
  if (errors.length > 0) return { ok: false, errors };
  try {
    const queries =
      mode === "combined"
        ? [compileCombined(plan, catalog, scope, maxCandidates)]
        : compileSeparate(plan, catalog, scope, maxCandidates);
    return { ok: true, mode, queries };
  } catch {
    return fail();
  }
}

/** Internal B2 projection. Field names and IDs come only from the freshly
 * authorized context/batches, never from the plan. Reapply mandatory filters.
 * Reject oversized projections as a whole, without returning raw JSONB. */
export function compileSearchHydration(
  input: Readonly<{
    plan: ValidatedSearchPlan;
    catalog: SearchCatalog;
    scope: SearchScope;
    ids: readonly string[];
    fields: readonly string[];
    maxBytes: number;
  }>,
): CompiledSearchQuery | null {
  const { plan, catalog, scope, ids, fields, maxBytes } = input;
  if (
    !isBuiltSearchCatalog(catalog) ||
    !isValidatedForCatalog(plan, catalog) ||
    !validScope(scope) ||
    ids.length < 1 ||
    ids.length > SEARCH_V2_LIMITS.maxCandidates ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 1024 * 1024 ||
    patternErrors(plan).length
  )
    return null;
  const params = new Parameters(scope, ids.length);
  const filters = compileAll(plan.filters, catalog, params);
  const canonical = params.add([...ids]);
  const keys = params.add([...fields]);
  const bytes = params.add(maxBytes);
  return {
    text: `WITH projected AS MATERIALIZED (
      SELECT fiches.id, fiches.organization_id, fiches.fiche_collecte_id,
             fiches.legacy_id, fiches.legacy_kind, fiches.created_at,
             fiches.conversation_id, fiches.app_user_id, fiches.created_by,
             COALESCE((SELECT jsonb_object_agg(e.key, e.value)
               FROM jsonb_each(CASE WHEN jsonb_typeof(fiches.data) = 'object' THEN fiches.data ELSE '{}'::jsonb END) e
               WHERE e.key = ANY(${keys}::text[])), '{}'::jsonb) AS data
      ${SCOPED_FROM}
       AND fiches.id = ANY(${canonical}::uuid[])
       AND (${filters})
      LIMIT $6::integer
    ), bounded AS (
      SELECT COALESCE(sum(octet_length(data::text)), 0) > ${bytes}::integer AS oversized FROM projected
    )
    SELECT id, organization_id, fiche_collecte_id, legacy_id, legacy_kind, created_at,
           conversation_id, app_user_id, created_by, oversized,
           CASE WHEN oversized THEN NULL ELSE data END AS data
      FROM projected CROSS JOIN bounded`,
    values: params.values,
  };
}

/** At most three scoped records, four approved fields, twelve scalar samples.
 * No IDs leave the query. Long values are omitted (not anonymized/truncated). */
export function compileSearchSamples(
  scope: SearchScope,
  catalog: SearchCatalog,
  names: readonly string[],
): CompiledSearchQuery | null {
  if (
    !validScope(scope) ||
    !isBuiltSearchCatalog(catalog) ||
    names.length < 1 ||
    names.length > 4 ||
    names.some((name) => !catalog.some((field) => field.name === name))
  )
    return null;
  const params = new Parameters(scope, 3);
  const keys = params.add([...names]);
  return {
    text: `WITH sampled AS MATERIALIZED (
      SELECT fiches.data ${SCOPED_FROM}
      ORDER BY fiches.id LIMIT $6::integer
    ) SELECT e.key AS field, e.value #>> '{}' AS value
      FROM sampled CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(sampled.data) = 'object' THEN sampled.data ELSE '{}'::jsonb END) e
      WHERE e.key = ANY(${keys}::text[]) AND jsonb_typeof(e.value) IN ('string', 'number')
        AND char_length(e.value #>> '{}') BETWEEN 1 AND 150
      LIMIT 12`,
    values: params.values,
  };
}

function v3Escape(term: string): string {
  return term.replace(/[\\.^$|?*+()[\]{}]/g, "\\$&");
}

function v3Pattern(term: string, mode: "whole" | "prefix" | "contains"): string | null {
  const parts = term
    .trim()
    .split(/[\s-]+/)
    .filter((part) => part !== "")
    .map(v3Escape);
  if (parts.length === 0) return null;
  const body = parts.join("[\\s-]+");
  const pattern = mode === "whole" ? `\\m${body}\\M` : mode === "prefix" ? `\\m${body}` : body;
  return pattern.length <= SEARCH_V2_LIMITS.patternCharacters ? pattern : null;
}

function v3KeywordExpression(
  keyword: ValidatedSearchV3Intent["keywords"][number],
  catalog: SearchCatalog,
  params: Parameters,
): string {
  const expressions: string[] = [];
  const terms = [keyword.text, ...keyword.synonyms];
  for (const alias of keyword.fields) {
    const field = catalog.find((entry) => entry.alias === alias);
    if (!field) throw new Error("COMPILATION_ERROR");
    const key = params.field(field.name);
    const json = `(fiches.data -> ${key})`;
    const value = `(CASE WHEN jsonb_typeof(${json}) = 'string' THEN (fiches.data ->> ${key}) ELSE NULL END)`;
    const isMulti = field.type === "multi";
    const arrayExpr = `CASE WHEN jsonb_typeof(${json}) = 'array' THEN ${json} ELSE '[]'::jsonb END`;
    const matchRegex = (pattern: string): string => {
      const bound = params.add(pattern);
      if (isMulti) {
        return `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${arrayExpr}) AS elem WHERE (elem COLLATE "default") ~* ${bound}::text)`;
      }
      return `((${value}) COLLATE "default") ~* ${bound}::text`;
    };
    for (const term of terms) {
      for (const mode of ["whole", "prefix", "contains"] as const) {
        const pattern = v3Pattern(term, mode);
        if (pattern !== null) expressions.push(matchRegex(pattern));
      }
      if (!/[\s-]/.test(term.trim()) && [...term].length >= 4) {
        if (isMulti) {
          expressions.push(
            `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${arrayExpr}) AS elem WHERE (${compileFuzzyMatch("elem", [term], params)}))`,
          );
        } else {
          expressions.push(`(${compileFuzzyMatch(value, [term], params)})`);
        }
      }
    }
  }
  if (expressions.length === 0) throw new Error("COMPILATION_ERROR");
  return `(CASE WHEN (${expressions.join(" OR ")}) THEN ${params.add(10)}::integer ELSE 0 END)`;
}

/** Search V3 : mots-clés indépendants (OR), un seul suffit, méthodes déterministes. */
export function compileSearchV3Intent(
  input: Readonly<{
    intent: ValidatedSearchV3Intent;
    catalog: SearchCatalog;
    scope: SearchScope;
    maxCandidates: number;
  }>,
): SearchCompilation {
  const { intent, catalog, scope, maxCandidates } = input;
  if (
    !isBuiltSearchCatalog(catalog) ||
    !isValidatedV3ForCatalog(intent, catalog) ||
    !validScope(scope) ||
    !Number.isInteger(maxCandidates) ||
    maxCandidates < 1 ||
    maxCandidates > SEARCH_V2_LIMITS.maxCandidates
  )
    return fail();
  try {
    const params = new Parameters(scope, maxCandidates);
    const scores = intent.keywords.map((keyword) => v3KeywordExpression(keyword, catalog, params));
    const scoreSql = scores.length === 0 ? "1" : `(${scores.join(" + ")})`;
    const filters = compileAll(intent.filters, catalog, params);
    const text = `WITH scored AS (
 SELECT fiches.id AS record_id, ${scoreSql} AS score
 ${SCOPED_FROM}
   AND (${filters})
)
SELECT record_id, score FROM scored
 WHERE score > 0
 ORDER BY score DESC, record_id ASC
 LIMIT $6::integer`;
    return { ok: true, mode: "combined", queries: [{ text, values: params.values }] };
  } catch {
    return fail();
  }
}

/** Hydratation V3 avec réapplication des filtres d'intention. */
export function compileSearchV3Hydration(
  input: Readonly<{
    intent: ValidatedSearchV3Intent;
    catalog: SearchCatalog;
    scope: SearchScope;
    ids: readonly string[];
    fields: readonly string[];
    maxBytes: number;
  }>,
): CompiledSearchQuery | null {
  const { intent, catalog, scope, ids, fields, maxBytes } = input;
  if (
    !isBuiltSearchCatalog(catalog) ||
    !isValidatedV3ForCatalog(intent, catalog) ||
    !validScope(scope) ||
    ids.length < 1 ||
    ids.length > SEARCH_V2_LIMITS.maxCandidates ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 1024 * 1024
  )
    return null;
  const params = new Parameters(scope, ids.length);
  const filterSql = compileAll(intent.filters, catalog, params);
  const canonical = params.add([...ids]);
  const keys = params.add([...fields]);
  const bytes = params.add(maxBytes);
  return {
    text: `WITH projected AS MATERIALIZED (
      SELECT fiches.id, fiches.organization_id, fiches.fiche_collecte_id,
             fiches.legacy_id, fiches.legacy_kind, fiches.created_at,
             fiches.conversation_id, fiches.app_user_id, fiches.created_by,
             COALESCE((SELECT jsonb_object_agg(e.key, e.value)
               FROM jsonb_each(CASE WHEN jsonb_typeof(fiches.data) = 'object' THEN fiches.data ELSE '{}'::jsonb END) e
               WHERE e.key = ANY(${keys}::text[])), '{}'::jsonb) AS data
      ${SCOPED_FROM}
       AND fiches.id = ANY(${canonical}::uuid[])
       AND (${filterSql})
      LIMIT $6::integer
    ), bounded AS (
      SELECT COALESCE(sum(octet_length(data::text)), 0) > ${bytes}::integer AS oversized FROM projected
    )
    SELECT id, organization_id, fiche_collecte_id, legacy_id, legacy_kind, created_at,
           conversation_id, app_user_id, created_by, oversized,
           CASE WHEN oversized THEN NULL ELSE data END AS data
      FROM projected CROSS JOIN bounded`,
    values: params.values,
  };
}

/** Search V4 : filtre principal par classe, filtres V3, mots-clés de précision optionnels. */
export function compileSearchV4Intent(
  input: Readonly<{
    intent: ValidatedSearchV4Intent;
    catalog: SearchCatalog;
    scope: SearchScope;
    maxCandidates: number;
  }>,
): SearchCompilation {
  const { intent, catalog, scope, maxCandidates } = input;
  if (
    !isBuiltSearchCatalog(catalog) ||
    !isValidatedV4ForCatalog(intent, catalog) ||
    !validScope(scope) ||
    !Number.isInteger(maxCandidates) ||
    maxCandidates < 1 ||
    maxCandidates > SEARCH_V2_LIMITS.maxCandidates
  )
    return fail();
  try {
    const params = new Parameters(scope, maxCandidates);
    const scores = intent.keywords.map((keyword) => v3KeywordExpression(keyword, catalog, params));
    const scoreSql = scores.length === 0 ? "0" : `(${scores.join(" + ")})`;
    const filters = compileAll(intent.filters, catalog, params);
    const classesParam = params.add(intent.classes);
    const text = `WITH scored AS (
 SELECT fiches.id AS record_id,
   (CASE WHEN ${scoreSql} > 0 THEN ${scoreSql} + 1 ELSE 1 END) AS score
 ${SCOPED_FROM}
   AND fiches.classe_id = ANY(${classesParam}::uuid[])
   AND (${filters})
)
SELECT record_id, score FROM scored
 ORDER BY score DESC, record_id ASC
 LIMIT $6::integer`;
    return { ok: true, mode: "combined", queries: [{ text, values: params.values }] };
  } catch {
    return fail();
  }
}

/** Hydratation V4 : réappliquer classe + filtres et projeter uniquement les champs demandés. */
export function compileSearchV4Hydration(
  input: Readonly<{
    intent: ValidatedSearchV4Intent;
    catalog: SearchCatalog;
    scope: SearchScope;
    ids: readonly string[];
    fields: readonly string[];
    maxBytes: number;
  }>,
): CompiledSearchQuery | null {
  const { intent, catalog, scope, ids, fields, maxBytes } = input;
  if (
    !isBuiltSearchCatalog(catalog) ||
    !isValidatedV4ForCatalog(intent, catalog) ||
    !validScope(scope) ||
    ids.length < 1 ||
    ids.length > SEARCH_V2_LIMITS.maxCandidates ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 1024 * 1024
  )
    return null;
  try {
    const params = new Parameters(scope, ids.length);
    const filterSql = compileAll(intent.filters, catalog, params);
    const classesParam = params.add(intent.classes);
    const canonical = params.add([...ids]);
    const keys = params.add([...fields]);
    const bytes = params.add(maxBytes);
    return {
      text: `WITH projected AS MATERIALIZED (
      SELECT fiches.id, fiches.organization_id, fiches.fiche_collecte_id,
             fiches.legacy_id, fiches.legacy_kind, fiches.created_at,
             fiches.conversation_id, fiches.app_user_id, fiches.created_by,
             COALESCE((SELECT jsonb_object_agg(e.key, e.value)
               FROM jsonb_each(CASE WHEN jsonb_typeof(fiches.data) = 'object' THEN fiches.data ELSE '{}'::jsonb END) e
               WHERE e.key = ANY(${keys}::text[])), '{}'::jsonb) AS data
      ${SCOPED_FROM}
       AND fiches.classe_id = ANY(${classesParam}::uuid[])
       AND fiches.id = ANY(${canonical}::uuid[])
       AND (${filterSql})
      LIMIT $6::integer
    ), bounded AS (
      SELECT COALESCE(sum(octet_length(data::text)), 0) > ${bytes}::integer AS oversized FROM projected
    )
    SELECT id, organization_id, fiche_collecte_id, legacy_id, legacy_kind, created_at,
           conversation_id, app_user_id, created_by, oversized,
           CASE WHEN oversized THEN NULL ELSE data END AS data
      FROM projected CROSS JOIN bounded`,
      values: params.values,
    };
  } catch {
    return null;
  }
}
