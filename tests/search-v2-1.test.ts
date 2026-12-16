import { describe, expect, it } from "vitest";
import { parseRetrieval } from "@/application/use-cases/fiches/retrieval/model-retrieval";
import { buildSearchPlanPrompt } from "@/application/use-cases/fiches/retrieval/search-v2/search-plan-prompt";
import {
  DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS,
  DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS,
} from "@/domain/fiche-retrieval";
import {
  buildSearchCatalog,
  observeSearchCatalog,
  type SearchScope,
} from "@/domain/search-v2/search-catalog";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import { compileSearchPlan } from "@/infrastructure/db/search-v2/compile-search-plan";

const catalog = buildSearchCatalog(
  [
    { name: "nom", label: "Nom", type: "text", required: true },
    { name: "tags", label: "Tags", type: "multi", required: false, options: ["sport", "running"] },
    { name: "ville", label: "Ville", type: "select", required: false, options: ["Paris", "Lyon"] },
    { name: "prix", label: "Prix", type: "number", required: false },
  ],
  [{ name: "nom" }, { name: "tags" }, { name: "ville" }, { name: "prix" }],
  {
    enabled: true,
    mode: "all",
    ficheIds: [],
    fieldUsage: { nom: "context", tags: "context", ville: "context", prix: "context" },
  },
);

const scope: SearchScope = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  linkId: "00000000-0000-4000-8000-000000000002",
  channelId: "page",
  modelId: "00000000-0000-4000-8000-000000000003",
  modelVersion: 1,
  selection: { mode: "all" },
};

function plan(condition: unknown) {
  return {
    version: 1,
    filters: [],
    strategies: [{ id: "q1", priority: 1, all: [condition] }],
  };
}

function compile(condition: unknown) {
  const validation = validateSearchPlan(JSON.stringify(plan(condition)), catalog);
  if (!validation.ok || validation.errors.length) {
    throw new Error(JSON.stringify(validation.errors));
  }
  const result = compileSearchPlan({
    plan: validation.plan,
    catalog,
    scope,
    maxCandidates: 10,
  });
  if (!result.ok) throw new Error("Compilation failed");
  return result.queries[0]!;
}

describe("Search V2.1 — multi et fuzzy", () => {
  it("indexe les champs multi avec les opérateurs texte", () => {
    const tags = catalog.find((field) => field.name === "tags");
    expect(tags?.type).toBe("multi");
    expect(tags?.operators).toEqual(["eq", "in", "match", "exists"]);
  });

  it("configure les budgets du planificateur par modèle avec bornes serveur", () => {
    const parsed = parseRetrieval({
      mode: "search_v2",
      indexFields: [{ name: "nom" }],
      plannerMaxTokens: 6000,
      plannerTimeoutMs: 30000,
    });
    expect(parsed?.plannerMaxTokens).toBe(6000);
    expect(parsed?.plannerTimeoutMs).toBe(30000);
    const defaults = parseRetrieval({
      mode: "search_v2",
      indexFields: [{ name: "nom" }],
    });
    expect(defaults?.plannerMaxTokens).toBe(DEFAULT_SEARCH_V2_PLANNER_MAX_TOKENS);
    expect(defaults?.plannerTimeoutMs).toBe(DEFAULT_SEARCH_V2_PLANNER_TIMEOUT_MS);
    const clamped = parseRetrieval({
      mode: "search_v2",
      indexFields: [{ name: "nom" }],
      plannerMaxTokens: 999999,
      plannerTimeoutMs: 1,
    });
    expect(clamped?.plannerMaxTokens).toBe(8192);
    expect(clamped?.plannerTimeoutMs).toBe(3000);
  });

  it("expose toutes les options select/multi dans le catalogue et le prompt", () => {
    expect(catalog.find((field) => field.name === "tags")?.options).toEqual(["sport", "running"]);
    expect(catalog.find((field) => field.name === "ville")?.options).toEqual(["Paris", "Lyon"]);
    const prompt = buildSearchPlanPrompt(
      {
        modelLabel: "Produits",
        description: "",
        intent: "",
        fields: observeSearchCatalog(catalog),
        samples: [{ field: "f1", values: ["Baskets Anosybe"] }],
        maxCandidates: 40,
      },
      "baskets",
    );
    expect(prompt).not.toBeNull();
    const parsed = JSON.parse(prompt ?? "{}") as {
      fields: { alias: string; options?: string[] }[];
      samples: unknown[];
    };
    expect(parsed.fields.find((field) => field.alias === "f2")?.options).toEqual([
      "sport",
      "running",
    ]);
    expect(parsed.fields.find((field) => field.alias === "f3")?.options).toEqual(["Paris", "Lyon"]);
    expect(parsed.samples).toEqual([{ field: "f1", values: ["Baskets Anosybe"] }]);
  });

  it("compile multi eq/in/match/exists sur un tableau JSONB", () => {
    const eq = compile({ field: "f2", op: "eq", value: "sport" });
    expect(eq.text).toContain("jsonb_array_elements_text");
    expect(eq.text.includes("jsonb_typeof((fiches.data -> $")).toBe(true);
    expect(eq.values).toContain("sport");

    const any = compile({ field: "f2", op: "in", values: ["sport", "running"] });
    expect(any.text).toContain("= ANY(");
    expect(any.values.some((value) => JSON.stringify(value) === '["running","sport"]')).toBe(true);

    const match = compile({ field: "f2", op: "match", mode: "whole_word", terms: ["sport"] });
    expect(match.text).toContain("jsonb_array_elements_text");
    expect(match.text).toContain("~*");

    const exists = compile({ field: "f2", op: "exists" });
    expect(exists.text).toContain("jsonb_array_length");
  });

  it("compile fuzzy avec levenshtein borné et paramétré", () => {
    const query = compile({ field: "f1", op: "match", mode: "fuzzy", terms: ["anosibe"] });
    expect(query.text).toContain("regexp_split_to_table");
    expect(query.text).toContain("levenshtein_less_equal(word, lower(");
    expect(query.text).toContain("::integer) <=");
    expect(query.text).not.toContain("anosibe");
    expect(query.values).toContain("anosibe");
    expect(query.values).toContain(1);
  });

  it("accepte le fuzzy sur multi mais le refuse sur select, number et les termes trop courts", () => {
    expect(
      validateSearchPlan(
        JSON.stringify(plan({ field: "f2", op: "match", mode: "fuzzy", terms: ["sport"] })),
        catalog,
      ).ok,
    ).toBe(true);
    for (const condition of [
      { field: "f3", op: "match", mode: "fuzzy", terms: ["sport"] },
      { field: "f4", op: "match", mode: "fuzzy", terms: ["sport"] },
      { field: "f1", op: "match", mode: "fuzzy", terms: ["abc"] },
      { field: "f1", op: "match", mode: "fuzzy", terms: ["deux mots"] },
    ]) {
      expect(validateSearchPlan(JSON.stringify(plan(condition)), catalog).ok).toBe(false);
    }
  });
});
