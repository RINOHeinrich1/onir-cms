import { SEARCH_V2_LIMITS, type SearchMatchMode } from "@/domain/search-v2/search-operators";

/** PostgreSQL ARE, not JavaScript RegExp. Outside bracket expressions, escape
 * every metacharacter. User terms are always literal, including backslashes.
 * The only regex syntax is emitted here; no flags or regex fragments from AI.
 */
export function buildSearchTextPattern(
  mode: SearchMatchMode,
  terms: readonly string[],
): string | null {
  if (terms.length === 0 || terms.length > SEARCH_V2_LIMITS.terms) return null;
  if (
    terms.some(
      (term) =>
        typeof term !== "string" ||
        !term.trim() ||
        term.length > SEARCH_V2_LIMITS.termCharacters ||
        /[\p{Cc}\p{Cs}]/u.test(term),
    )
  )
    return null;
  const alternatives = [...new Set(terms)]
    .sort()
    .map((term) => term.replace(/[\\.^$|?*+()[\]{}]/g, "\\$&"))
    .join("|");
  const group = `(?:${alternatives})`;
  let pattern: string;
  switch (mode) {
    case "exact":
      pattern = `\\A${group}\\Z`;
      break;
    case "prefix":
      pattern = `\\m${group}`;
      break;
    case "whole_word":
    case "phrase":
      pattern = `\\m${group}\\M`;
      break;
    case "substring":
      pattern = group;
      break;
    default:
      return null;
  }
  // Conservatively count UTF-16 units as in the domain. Never truncate a motif.
  return pattern.length <= SEARCH_V2_LIMITS.patternCharacters ? pattern : null;
}
