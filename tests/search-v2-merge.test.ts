import { describe, expect, it } from "vitest";
import { mergeSearchCandidates, selectSearchCandidates } from "@/domain/search-v2/candidate-merger";
import { buildSearchCatalog } from "@/domain/search-v2/search-catalog";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";

const catalog = buildSearchCatalog(
  [{ name: "nom", label: "Nom", type: "text", required: false }],
  [{ name: "nom" }],
  { enabled: true, mode: "all", ficheIds: [], fieldUsage: { nom: "context" } },
);
const validation = validateSearchPlan(
  JSON.stringify({
    version: 1,
    filters: [],
    strategies: [
      { id: "q1", priority: 3, all: [{ field: "f1", op: "eq", value: "basket" }] },
      {
        id: "q2",
        priority: 2,
        all: [{ field: "f1", op: "match", mode: "whole_word", terms: ["kiraro"] }],
      },
    ],
  }),
  catalog,
);
if (!validation.ok) throw Error("invalid fixture");
const plan = validation.plan;

describe("fusion Search V2", () => {
  it("cumule les stratégies, pas les doublons, et départage par ID", () => {
    const hits = [
      { recordId: "b", strategyId: "q1" },
      { recordId: "c", strategyId: "q2" },
      { recordId: "a", strategyId: "q1" },
      { recordId: "b", strategyId: "q2" },
      { recordId: "b", strategyId: "q1" },
      { recordId: "d", strategyId: "q1" },
    ];
    const expected = [
      { recordId: "b", score: 5 },
      { recordId: "a", score: 3 },
      { recordId: "d", score: 3 },
      { recordId: "c", score: 2 },
    ];
    expect(mergeSearchCandidates(plan, hits, 10)).toEqual(expected);
    expect(mergeSearchCandidates(plan, [...hits].reverse(), 10)).toEqual(expected);
  });
  it("sépare maxCandidates de maxResults", () => {
    const hits = Array.from({ length: 10 }, (_, i) => ({ recordId: `id-${i}`, strategyId: "q1" }));
    const pool = mergeSearchCandidates(plan, hits, 10);
    expect(pool.length).toBe(10);
    expect(selectSearchCandidates(pool, 5).length).toBe(5);
    expect(selectSearchCandidates(pool, 50).length).toBe(10);
    expect(pool.length).toBe(10);
  });
  it("limite le vivier après fusion de résultats locaux", () => {
    const hits = [
      { recordId: "a", strategyId: "q1" },
      { recordId: "b", strategyId: "q1" },
      { recordId: "b", strategyId: "q2" },
      { recordId: "c", strategyId: "q2" },
    ];
    expect(mergeSearchCandidates(plan, hits, 2)).toEqual([
      { recordId: "b", score: 5 },
      { recordId: "a", score: 3 },
    ]);
  });
  it("refuse les budgets invalides et les résultats hors contrat", () => {
    expect(() => mergeSearchCandidates(plan, [], 41)).toThrow("INVALID_SEARCH_BUDGET");
    expect(() => selectSearchCandidates([], 0)).toThrow("INVALID_SEARCH_BUDGET");
    expect(() => mergeSearchCandidates(plan, [{ recordId: "id", strategyId: "q9" }], 5)).toThrow(
      "INVALID_SEARCH_HITS",
    );
    expect(() => mergeSearchCandidates(plan, [{ recordId: "", strategyId: "q1" }], 5)).toThrow(
      "INVALID_SEARCH_HITS",
    );
    expect(() =>
      mergeSearchCandidates(
        plan,
        [
          { recordId: "a", strategyId: "q1" },
          { recordId: "b", strategyId: "q1" },
        ],
        1,
      ),
    ).toThrow("INVALID_SEARCH_HITS");
  });
});
