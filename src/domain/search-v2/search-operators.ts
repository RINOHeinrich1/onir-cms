export const SEARCH_V2_LIMITS = Object.freeze({
  fields: 24,
  strategies: 4,
  filters: 5,
  conditions: 5,
  terms: 12,
  termCharacters: 80,
  patternCharacters: 256,
  planBytes: 16 * 1024,
  maxAbsoluteNumber: 1e15,
  maxCandidates: 40,
  maxResults: 50,
});

export type SearchFieldType = "text" | "textarea" | "select" | "number";
export type SearchOperator =
  | "eq"
  | "in"
  | "match"
  | "exists"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between";
export const SEARCH_MATCH_MODES = ["exact", "prefix", "substring", "whole_word", "phrase"] as const;
export type SearchMatchMode = (typeof SEARCH_MATCH_MODES)[number];

export function isSearchFieldType(type: string): type is SearchFieldType {
  return type === "text" || type === "textarea" || type === "select" || type === "number";
}

export function searchOperators(type: SearchFieldType): readonly SearchOperator[] {
  return type === "number"
    ? ["eq", "in", "exists", "gt", "gte", "lt", "lte", "between"]
    : ["eq", "in", "match", "exists"];
}
