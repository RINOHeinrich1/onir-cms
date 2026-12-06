import { describe, expect, it } from "vitest";
import { buildSearchCatalog } from "@/domain/search-v2/search-catalog";
import {
  isValidatedForCatalog,
  searchFilterKey,
  validateSearchPlan,
} from "@/domain/search-v2/search-plan-validator";

const makeCatalog = () =>
  buildSearchCatalog(
    [
      { name: "nom", label: "Nom", type: "text", required: true },
      { name: "prix", label: "Prix", type: "number", required: false },
      { name: "secret", label: "Secret", type: "text", required: false },
    ],
    [{ name: "nom" }, { name: "prix" }, { name: "secret" }],
    {
      enabled: true,
      mode: "all",
      ficheIds: [],
      fieldUsage: { nom: "context", prix: "context_and_source" },
    },
  );
const catalog = makeCatalog();
const word = {
  field: "f1",
  op: "match",
  mode: "whole_word",
  terms: ["kiraro", "basket", "basket"],
};
const price = { field: "f2", op: "lt", value: 150000 };
const strategy = { id: "q1", priority: 3, all: [word] };
const plan = { version: 1, filters: [price], strategies: [strategy] };
const validate = (raw: unknown) => validateSearchPlan(JSON.stringify(raw), catalog);
const withCondition = (condition: unknown) => ({
  ...plan,
  strategies: [{ ...strategy, all: [condition] }],
});

describe("validation Search V2", () => {
  it("valide et canonicalise le plan nominal", () => {
    const result = validate(plan);
    if (!result.ok) throw Error("invalid");
    expect(result.errors).toEqual([]);
    expect(result.plan.filters).toEqual([price]);
    expect(result.plan.strategies).toEqual([
      { ...strategy, all: [{ ...word, terms: ["basket", "kiraro"] }] },
    ]);
    expect(Object.isFrozen(result.plan)).toBe(true);
    expect(Object.isFrozen(result.plan.strategies)).toBe(true);
    expect(isValidatedForCatalog(result.plan, catalog)).toBe(true);
    expect(isValidatedForCatalog(result.plan, makeCatalog())).toBe(false);
  });
  it("refuse un JSON invalide et un JSON UTF-8 surdimensionné", () => {
    expect(validateSearchPlan("{", catalog).ok).toBe(false);
    expect(validateSearchPlan(`"${"é".repeat(9000)}"`, catalog)).toEqual({
      ok: false,
      errors: [{ code: "PLAN_TOO_COMPLEX", section: "plan" }],
    });
  });
  it("refuse les propriétés hors contrat, même au niveau global", () => {
    for (const key of [
      "sql",
      "organizationId",
      "modelId",
      "linkId",
      "limit",
      "sort",
      "regex",
      "__proto__",
      "constructor",
    ]) {
      expect(validate({ ...plan, [key]: "secret" }).ok).toBe(false);
    }
  });
  it("refuse les champs hors catalogue et les chemins libres", () => {
    for (const field of ["secret", "f3", "f1.name", "__proto__", "constructor", "nom"]) {
      expect(validate(withCondition({ ...word, field }))).toEqual({
        ok: false,
        errors: [{ code: "UNKNOWN_FIELD", section: "strategies", index: 0, conditionIndex: 0 }],
      });
    }
  });
  it("refuse tout filtre global invalide avant les stratégies", () => {
    expect(validate({ ...plan, filters: [{ ...price, value: "150000" }] })).toEqual({
      ok: false,
      errors: [{ code: "INVALID_VALUE", section: "filters", conditionIndex: 0 }],
    });
  });
  it("ne compile jamais une stratégie dont une condition est invalide", () => {
    const result = validate({
      ...plan,
      strategies: [strategy, { id: "q2", priority: 2, all: [word, { ...word, field: "secret" }] }],
    });
    if (!result.ok) throw Error("invalid");
    expect(result.plan.strategies.map((item) => item.id)).toEqual(["q1"]);
    expect(result.errors).toEqual([
      { code: "UNKNOWN_FIELD", section: "strategies", index: 1, conditionIndex: 1 },
    ]);
  });
  it("refuse les opérateurs libres et les types incompatibles", () => {
    for (const condition of [
      { ...word, op: "regex" },
      { ...word, field: "f2" },
      { ...price, field: "f1" },
      { ...word, op: "sql" },
    ]) {
      expect(validate(withCondition(condition)).ok).toBe(false);
    }
  });
  it("refuse les motifs arbitraires mais accepte les caractères littéraux en mode substring", () => {
    expect(validate(withCondition({ ...word, pattern: ".*" })).ok).toBe(false);
    expect(validate(withCondition({ ...word, terms: ["a.*"] })).ok).toBe(false);
    expect(
      validate(withCondition({ ...word, mode: "substring", terms: ["a.*", "O'Reilly", "100%_"] }))
        .ok,
    ).toBe(true);
  });
  it("contrôle les limites de mots et les expressions Unicode", () => {
    expect(validate(withCondition({ ...word, terms: ["hébergement", "é", "中文"] })).ok).toBe(true);
    expect(
      validate(withCondition({ ...word, mode: "phrase", terms: ["chaussures de sport"] })).ok,
    ).toBe(true);
    expect(validate(withCondition({ ...word, mode: "prefix", terms: ["de sport"] })).ok).toBe(
      false,
    );
    expect(validate(withCondition({ ...word, mode: "phrase", terms: ["l'hôtel"] })).ok).toBe(false);
  });
  it("refuse les chaînes vides, trop longues ou non transportables", () => {
    for (const term of ["", "   ", "x".repeat(81), "a\u0000b", "\ud800"]) {
      expect(validate(withCondition({ ...word, mode: "substring", terms: [term] })).ok).toBe(false);
    }
  });
  it("valide in, eq, exists et les comparaisons numériques sans coercition", () => {
    for (const condition of [
      { field: "f1", op: "eq", value: "A" },
      { field: "f2", op: "in", values: [1, 2] },
      { field: "f2", op: "between", min: -10, max: 20 },
      { field: "f2", op: "exists" },
      { field: "f2", op: "gte", value: 2.5 },
    ]) {
      expect(validate(withCondition(condition)).ok).toBe(true);
    }
    for (const condition of [
      { field: "f2", op: "eq", value: "1" },
      { field: "f2", op: "in", values: [1, "2"] },
      { field: "f2", op: "between", min: 20, max: 10 },
      { field: "f2", op: "exists", value: true },
      { field: "f2", op: "gte", value: 1e16 },
    ]) {
      expect(validate(withCondition(condition)).ok).toBe(false);
    }
  });
  it("refuse un plan vide et une stratégie vide implicite", () => {
    expect(validate({ ...plan, strategies: [] }).ok).toBe(false);
    expect(validate({ ...plan, strategies: [{ ...strategy, all: [] }] }).ok).toBe(false);
    expect(validateSearchPlan(JSON.stringify(plan), []).ok).toBe(false);
  });
  it("autorise filter_only uniquement seul et avec un filtre", () => {
    const only = { id: "q2", priority: 1, kind: "filter_only" };
    expect(validate({ ...plan, strategies: [only] }).ok).toBe(true);
    expect(validate({ ...plan, filters: [], strategies: [only] }).ok).toBe(false);
    const mixed = validate({ ...plan, strategies: [strategy, only] });
    if (!mixed.ok) throw Error("invalid");
    expect(mixed.plan.strategies.map((item) => item.id)).toEqual(["q1"]);
  });
  it("refuse les IDs ambigus et les priorités hors bornes", () => {
    expect(validate({ ...plan, strategies: [strategy, strategy] }).ok).toBe(false);
    expect(validate({ ...plan, strategies: [{ ...strategy, id: "__proto__" }] }).ok).toBe(false);
    expect(validate({ ...plan, strategies: [{ ...strategy, priority: 4 }] }).ok).toBe(false);
  });
  it("applique les plafonds avant déduplication", () => {
    expect(validate({ ...plan, filters: Array(6).fill(price) }).ok).toBe(false);
    expect(
      validate({
        ...plan,
        strategies: Array.from({ length: 5 }, (_, i) => ({ ...strategy, id: `q${i + 1}` })),
      }).ok,
    ).toBe(false);
    expect(validate({ ...plan, strategies: [{ ...strategy, all: Array(6).fill(word) }] }).ok).toBe(
      false,
    );
    expect(validate(withCondition({ ...word, terms: Array(13).fill("x") })).ok).toBe(false);
  });
  it("déduplique les stratégies équivalentes et conserve la priorité maximale", () => {
    const second = {
      id: "q2",
      priority: 2,
      all: [{ ...word, terms: ["basket", "kiraro"] }, price],
    };
    const first = { ...strategy, all: [price, word, price] };
    const result = validate({ ...plan, strategies: [second, first] });
    if (!result.ok) throw Error("invalid");
    expect(result.plan.strategies.map((item) => item.id)).toEqual(["q1"]);
  });
  it("fournit une clé des filtres indépendante de leur ordre", () => {
    const a = validate({
      ...plan,
      filters: [price, { field: "f1", op: "in", values: ["a", "b"] }],
    });
    const b = validate({
      ...plan,
      filters: [{ field: "f1", op: "in", values: ["b", "a", "a"] }, price],
    });
    if (!a.ok || !b.ok) throw Error("invalid");
    expect(searchFilterKey(a.plan.filters)).toBe(searchFilterKey(b.plan.filters));
    const changed = validate({
      ...plan,
      filters: [
        { ...price, value: 150001 },
        { field: "f1", op: "in", values: ["a", "b"] },
      ],
    });
    if (!changed.ok) throw Error("invalid");
    expect(searchFilterKey(a.plan.filters) === searchFilterKey(changed.plan.filters)).toBe(false);
  });
});
