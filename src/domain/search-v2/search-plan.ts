import type { SearchMatchMode } from "./search-operators";

export type SearchScalar = string | number;
export type SearchCondition = Readonly<
  { field: string } & (
    | { op: "eq"; value: SearchScalar }
    | { op: "in"; values: readonly SearchScalar[] }
    | { op: "match"; mode: SearchMatchMode; terms: readonly string[] }
    | { op: "exists" }
    | { op: "gt" | "gte" | "lt" | "lte"; value: SearchScalar }
    | { op: "between"; min: SearchScalar; max: SearchScalar }
  )
>;

export type SearchStrategy = Readonly<
  { id: string; priority: 1 | 2 | 3 } & (
    | { all: readonly SearchCondition[] }
    | { kind: "filter_only" }
  )
>;
export type SearchPlan = Readonly<{
  version: 1;
  filters: readonly SearchCondition[];
  strategies: readonly SearchStrategy[];
}>;

/** Marque statique : seul le validateur construit ce type. Pas une autorisation DB. */
declare const validatedPlan: unique symbol;
export type ValidatedSearchPlan = SearchPlan & { readonly [validatedPlan]: true };
