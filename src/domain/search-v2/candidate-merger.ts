import type { SearchCandidate, SearchStrategyHit } from "./search-candidate";
import { SEARCH_V2_LIMITS } from "./search-operators";
import type { ValidatedSearchPlan } from "./search-plan";

function checkLimit(value: number, ceiling: number): void {
  if (!Number.isInteger(value) || value < 1 || value > ceiling) {
    throw new Error("INVALID_SEARCH_BUDGET");
  }
}

/** Pour le mode SELECT séparés : chaque stratégie fournit au plus maxCandidates IDs.
 * Le score compte chaque stratégie canonique au plus une fois. Pas d'hydratation ici.
 * Un résultat hors contrat du repository est une erreur, jamais une permission.
 */
export function mergeSearchCandidates(
  plan: ValidatedSearchPlan,
  hits: readonly SearchStrategyHit[],
  maxCandidates: number,
): SearchCandidate[] {
  checkLimit(maxCandidates, SEARCH_V2_LIMITS.maxCandidates);
  if (hits.length > maxCandidates * plan.strategies.length) throw new Error("INVALID_SEARCH_HITS");
  const priorities = new Map(plan.strategies.map((strategy) => [strategy.id, strategy.priority]));
  const seen = new Map<string, Set<string>>();
  const scores = new Map<string, number>();
  for (const { recordId, strategyId } of hits) {
    const priority = priorities.get(strategyId);
    if (
      priority === undefined ||
      typeof recordId !== "string" ||
      !recordId ||
      recordId.length > 128
    ) {
      throw new Error("INVALID_SEARCH_HITS");
    }
    const records = seen.get(strategyId) ?? new Set<string>();
    if (records.has(recordId)) continue;
    records.add(recordId);
    if (records.size > maxCandidates) throw new Error("INVALID_SEARCH_HITS");
    seen.set(strategyId, records);
    scores.set(recordId, (scores.get(recordId) ?? 0) + priority);
  }
  return [...scores]
    .map(([recordId, score]) => ({ recordId, score }))
    .sort(
      (a, b) =>
        b.score - a.score || (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0),
    )
    .slice(0, maxCandidates);
}

/** Appliquer seulement après le classement global. Ne redéfinit pas le vivier. */
export function selectSearchCandidates(
  candidates: readonly SearchCandidate[],
  maxResults: number,
): SearchCandidate[] {
  checkLimit(maxResults, SEARCH_V2_LIMITS.maxResults);
  return candidates.slice(0, maxResults);
}
