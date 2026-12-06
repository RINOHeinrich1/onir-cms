import { describe, expect, it } from "vitest";
import { buildSearchCatalog, type SearchScope } from "@/domain/search-v2/search-catalog";
import type { ValidatedSearchPlan } from "@/domain/search-v2/search-plan";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import { FICHE_RUNTIME_SCOPE_SQL } from "@/infrastructure/db/fiche-runtime-scope";
import { buildSearchTextPattern } from "@/infrastructure/db/search-v2/build-text-pattern";
import {
  type CompiledSearchQuery,
  compileSearchPlan,
} from "@/infrastructure/db/search-v2/compile-search-plan";

const makeCatalog = () =>
  buildSearchCatalog(
    [
      { name: "nom", label: "Nom", type: "text", required: true },
      { name: "prix", label: "Prix", type: "number", required: false },
      { name: "categorie", label: "Catégorie", type: "select", required: false },
      { name: "secret", label: "Secret", type: "text", required: false },
    ],
    [{ name: "nom" }, { name: "prix" }, { name: "categorie" }, { name: "secret" }],
    {
      enabled: true,
      mode: "all",
      ficheIds: [],
      fieldUsage: { nom: "context", prix: "context", categorie: "context" },
    },
  );
const catalog = makeCatalog();
const scope: SearchScope = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  linkId: "00000000-0000-4000-8000-000000000002",
  channelId: "page",
  modelId: "00000000-0000-4000-8000-000000000003",
  modelVersion: 3,
  selection: { mode: "all" },
};
const filter = { field: "f2", op: "lt", value: 150000 };
const first = {
  id: "q1",
  priority: 3,
  all: [{ field: "f1", op: "match", mode: "whole_word", terms: ["basket", "kiraro"] }],
};
const second = { id: "q2", priority: 2, all: [{ field: "f3", op: "eq", value: "sport" }] };
function validated(raw: unknown = { version: 1, filters: [filter], strategies: [first, second] }) {
  const result = validateSearchPlan(JSON.stringify(raw), catalog);
  if (!result.ok || result.errors.length) throw new Error("Invalid test plan");
  return result.plan;
}
const compile = (raw: unknown, mode: "combined" | "separate" = "combined") => {
  const result = compileSearchPlan({
    plan: validated(raw),
    catalog,
    scope,
    maxCandidates: 10,
    mode,
  });
  if (!result.ok) throw new Error("Compilation failed");
  return result.queries;
};
const one = (condition: unknown) => ({
  version: 1,
  filters: [],
  strategies: [{ id: "q1", priority: 1, all: [condition] }],
});
function placeholders(query: CompiledSearchQuery) {
  const found = [
    ...new Set([...query.text.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))),
  ].sort((a, b) => a - b);
  expect(found).toEqual(query.values.map((_, i) => i + 1));
}

describe("construction des motifs PostgreSQL ARE", () => {
  it("construit les cinq modes sans syntaxe issue de l'IA", () => {
    expect(buildSearchTextPattern("exact", ["a", "b"])).toBe("\\A(?:a|b)\\Z");
    expect(buildSearchTextPattern("prefix", ["a", "b"])).toBe("\\m(?:a|b)");
    expect(buildSearchTextPattern("whole_word", ["a", "b"])).toBe("\\m(?:a|b)\\M");
    expect(buildSearchTextPattern("phrase", ["chaussures de sport"])).toBe(
      "\\m(?:chaussures de sport)\\M",
    );
    expect(buildSearchTextPattern("substring", ["a", "b"])).toBe("(?:a|b)");
  });
  it("échappe les métacaractères ARE, y compris les antislashs et les groupes", () => {
    const hostile = String.raw`(?i).*a|b[0-9]{2}^$+?\1`;
    expect(buildSearchTextPattern("substring", [hostile])).toBe(
      String.raw`(?:\(\?i\)\.\*a\|b\[0-9\]\{2\}\^\$\+\?\\1)`,
    );
  });
  it("conserve les littéraux SQL et Unicode sans les transformer en syntaxe", () => {
    expect(buildSearchTextPattern("substring", ["O'Reilly", "100%_", "hébergement", "中文"])).toBe(
      "(?:100%_|O'Reilly|hébergement|中文)",
    );
    expect(buildSearchTextPattern("whole_word", ["kiraro", "basket", "basket"])).toBe(
      "\\m(?:basket|kiraro)\\M",
    );
  });
  it("contrôle la taille finale échappée, pas seulement la taille des termes", () => {
    expect(buildSearchTextPattern("substring", ["*".repeat(80), ".".repeat(80)])).toBe(null);
    expect(
      buildSearchTextPattern("substring", ["a".repeat(80), "b".repeat(80), "c".repeat(80)])?.length,
    ).toBe(246);
    expect(buildSearchTextPattern("substring", ["a\u0000b"])).toBe(null);
    expect(buildSearchTextPattern("substring", [])).toBe(null);
  });
});

describe("compilateur Search V2", () => {
  it("compile par défaut un SELECT mutualisé, sans restitution du JSONB", () => {
    const result = compileSearchPlan({ plan: validated(), catalog, scope, maxCandidates: 10 });
    if (!result.ok) throw new Error("Compilation failed");
    expect(result.mode).toBe("combined");
    expect(result.queries.length).toBe(1);
    const query = result.queries[0]!;
    expect(query.text.includes("SELECT record_id, score FROM scored")).toBe(true);
    expect(query.text.includes("WHERE score > 0")).toBe(true);
    expect(query.text.includes("ORDER BY score DESC, record_id ASC")).toBe(true);
    expect(query.text.includes("LIMIT $6::integer")).toBe(true);
    expect(query.text.includes("ELSE 0 END) + (CASE WHEN")).toBe(true);
    expect(query.values.slice(0, 6)).toEqual([
      scope.organizationId,
      scope.linkId,
      scope.modelId,
      null,
      3,
      10,
    ]);
    placeholders(query);
  });
  it("applique les mêmes prédicats d'autorisation à toutes les requêtes", () => {
    const raw = { version: 1, filters: [filter], strategies: [first, second] };
    for (const query of [...compile(raw), ...compile(raw, "separate")]) {
      for (const clause of [
        "fiches.organization_id = $1",
        "m.organization_id = fiches.organization_id",
        "m.id = $3",
        "m.version = $5::integer",
        "fiches.archivee = false",
        "l.id = $2 AND l.organization_id = $1",
        FICHE_RUNTIME_SCOPE_SQL,
        "fiches.id::text = ANY($4::text[])",
        "fiches.legacy_id::text = ANY($4::text[])",
      ]) {
        expect(query.text.includes(clause)).toBe(true);
      }
      expect(query.values.includes(150000)).toBe(true);
      placeholders(query);
    }
  });
  it("ne transforme jamais une sélection vide en all", () => {
    const ids = ["00000000-0000-4000-8000-000000000004"];
    for (const selected of [[], ids]) {
      const result = compileSearchPlan({
        plan: validated(),
        catalog,
        scope: { ...scope, selection: { mode: "selected", ids: selected } },
        maxCandidates: 10,
      });
      if (!result.ok) throw new Error("Compilation failed");
      expect(result.queries[0]!.values[3]).toEqual(selected);
      expect(result.queries[0]!.values[3] === selected).toBe(false);
    }
  });
  it("isole les branches et garde leur identité en métadonnée", () => {
    const queries = compile(
      { version: 1, filters: [filter], strategies: [first, second] },
      "separate",
    );
    expect(queries.map((query) => query.strategyId)).toEqual(["q1", "q2"]);
    expect(queries[0]!.values.includes("sport")).toBe(false);
    expect(queries[1]!.values.includes("\\m(?:basket|kiraro)\\M")).toBe(false);
    for (const query of queries) {
      expect(query.text.includes("ORDER BY score DESC, record_id ASC")).toBe(true);
      expect(query.values[5]).toBe(10);
    }
  });
  it("ne concatène ni valeurs hostiles, ni noms JSON, ni motifs au SQL", () => {
    const term = "x'); DROP TABLE fiches; -- %_ .* \\";
    const query = compile(one({ field: "f1", op: "match", mode: "substring", terms: [term] }))[0]!;
    expect(query.text.includes(term)).toBe(false);
    expect(query.text.includes("DROP TABLE")).toBe(false);
    expect(query.text.includes("nom")).toBe(false);
    expect(query.text.includes("~* $")).toBe(true);
    expect(query.values.includes("nom")).toBe(true);
    expect(query.values.includes(buildSearchTextPattern("substring", [term]))).toBe(true);
    const exact = compile(one({ field: "f1", op: "eq", value: term }))[0]!;
    expect(exact.text.includes(term)).toBe(false);
    expect(exact.values.includes(term)).toBe(true);
    placeholders(exact);
  });
  it("protège tous les opérateurs numériques avec CASE et le type JSON number", () => {
    for (const condition of [
      { op: "eq", value: 0 },
      { op: "in", values: [0, 3] },
      { op: "exists" },
      { op: "gt", value: 0 },
      { op: "gte", value: -1 },
      { op: "lt", value: 2.5 },
      { op: "lte", value: 4 },
      { op: "between", min: 0, max: 2 },
    ]) {
      const query = compile(one({ field: "f2", ...condition }))[0]!;
      expect(query.text.includes("CASE WHEN jsonb_typeof((fiches.data -> $")).toBe(true);
      expect(query.text.includes("= 'number' THEN (fiches.data ->> $")).toBe(true);
      expect(query.text.includes("::numeric ELSE NULL END")).toBe(true);
      expect(query.text.includes("fiches.data::text")).toBe(false);
      placeholders(query);
    }
  });
  it("compile in typé et between inclusif sans interpoler les valeurs", () => {
    const query = compile(one({ field: "f2", op: "in", values: [1, 2] }))[0]!;
    expect(query.text.includes("::numeric[])")).toBe(true);
    expect(query.values.some((value) => JSON.stringify(value) === "[1,2]")).toBe(true);
    const range = compile(one({ field: "f2", op: "between", min: 5, max: 7 }))[0]!;
    expect(range.text.includes("BETWEEN $8::numeric AND $9::numeric")).toBe(true);
    expect(range.values.slice(7, 9)).toEqual([5, 7]);
  });
  it("contrôle le type texte et la chaîne vide, avec comparaison exacte sensible à la casse", () => {
    for (const condition of [
      { op: "exists" },
      { op: "eq", value: "ABC" },
      { op: "in", values: ["ABC", "abc"] },
    ]) {
      const query = compile(one({ field: "f1", ...condition }))[0]!;
      expect(query.text.includes("= 'string' THEN NULLIF(")).toBe(true);
      expect(query.text.includes('COLLATE "C"')).toBe(true);
      expect(query.text.includes("ELSE NULL END")).toBe(true);
      placeholders(query);
    }
    const query = compile(one({ field: "f1", op: "match", mode: "prefix", terms: ["héberg"] }))[0]!;
    expect(query.text.includes('COLLATE "default") ~*')).toBe(true);
  });
  it("mutualise le paramètre des clés JSON identiques et conserve les AND", () => {
    const query = compile({
      version: 1,
      filters: [filter],
      strategies: [{ ...first, all: [...first.all, { field: "f2", op: "gte", value: 0 }] }, second],
    })[0]!;
    expect(query.values.filter((value) => value === "prix").length).toBe(1);
    expect(query.text.includes(" AND ")).toBe(true);
    placeholders(query);
  });
  it("supporte filter_only sans retirer son filtre global", () => {
    const raw = {
      version: 1,
      filters: [filter],
      strategies: [{ id: "q1", priority: 1, kind: "filter_only" }],
    };
    for (const query of [...compile(raw), ...compile(raw, "separate")]) {
      expect(query.values.includes(150000)).toBe(true);
      placeholders(query);
    }
  });
  it("refuse atomiquement un motif final trop long, même avec une branche valide", () => {
    const plan = validated({
      version: 1,
      filters: [filter],
      strategies: [
        first,
        {
          ...second,
          all: [
            {
              field: "f1",
              op: "match",
              mode: "substring",
              terms: ["*".repeat(80), ".".repeat(80)],
            },
          ],
        },
      ],
    });
    expect(compileSearchPlan({ plan, catalog, scope, maxCandidates: 10 })).toEqual({
      ok: false,
      errors: [{ code: "INVALID_PATTERN", section: "strategies", index: 1, conditionIndex: 0 }],
    });
  });
  it("refuse un motif trop long dans les filtres globaux", () => {
    const plan = validated({
      version: 1,
      filters: [
        { field: "f1", op: "match", mode: "substring", terms: ["*".repeat(80), ".".repeat(80)] },
      ],
      strategies: [first],
    });
    expect(
      compileSearchPlan({ plan, catalog, scope, maxCandidates: 10, mode: "separate" }),
    ).toEqual({
      ok: false,
      errors: [{ code: "INVALID_PATTERN", section: "filters", conditionIndex: 0 }],
    });
  });
  it("refuse plans forgés, catalogues différents et catalogues non issus du constructeur", () => {
    const plan = validated();
    const forged = { ...plan } as ValidatedSearchPlan;
    expect(compileSearchPlan({ plan: forged, catalog, scope, maxCandidates: 10 }).ok).toBe(false);
    expect(compileSearchPlan({ plan, catalog: makeCatalog(), scope, maxCandidates: 10 }).ok).toBe(
      false,
    );
    const copied = Object.freeze([...catalog]);
    const fakeValidation = validateSearchPlan(JSON.stringify(plan), copied);
    if (!fakeValidation.ok) throw new Error("Invalid test plan");
    expect(
      compileSearchPlan({ plan: fakeValidation.plan, catalog: copied, scope, maxCandidates: 10 })
        .ok,
    ).toBe(false);
  });
  it("refuse budgets et portée mal formés sans requête de repli", () => {
    for (const limit of [0, 41, 1.5, Number.NaN]) {
      expect(
        compileSearchPlan({ plan: validated(), catalog, scope, maxCandidates: limit }).ok,
      ).toBe(false);
    }
    for (const bad of [
      { ...scope, modelVersion: 0 },
      { ...scope, modelId: "x" },
      { ...scope, organizationId: "" },
      { ...scope, channelId: "" },
    ]) {
      expect(
        compileSearchPlan({ plan: validated(), catalog, scope: bad, maxCandidates: 10 }).ok,
      ).toBe(false);
    }
  });
});
