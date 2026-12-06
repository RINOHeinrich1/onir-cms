import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { mergeSearchCandidates } from "@/domain/search-v2/candidate-merger";
import { buildSearchCatalog, type SearchScope } from "@/domain/search-v2/search-catalog";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { compileSearchPlan } from "@/infrastructure/db/search-v2/compile-search-plan";
import { makeOrganization, setupDb } from "./helpers/db";

// These tests exercise the generated SQL itself. B2 must separately prove
// authorization, read-only transactions, cancellation, timeouts and hydration.
let pool: Pool;
let scope: SearchScope;
let foreignScope: SearchScope;
let otherLink: string;
const ids: Record<string, string> = {};
const definition: TemplateDefinition = {
  key: "search-v2-test",
  label: "Recherche V2",
  description: "",
  systemPrompt: "",
  renderTemplate: "",
  fields: [
    { name: "nom", label: "Nom", type: "text", required: false },
    { name: "prix", label: "Prix", type: "number", required: false },
  ],
};
const catalog = buildSearchCatalog(definition.fields, [{ name: "nom" }, { name: "prix" }], {
  enabled: true,
  mode: "all",
  ficheIds: [],
  fieldUsage: { nom: "context", prix: "context" },
});
async function link(organizationId: string, hash: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    "INSERT INTO chat_links (organization_id, token_hash, type) VALUES ($1,$2,'standard') RETURNING id",
    [organizationId, hash],
  );
  return result.rows[0]!.id;
}
async function makeScope(name: string): Promise<SearchScope> {
  const organizationId = await makeOrganization(pool, name);
  const result = await pool.query<{ id: string }>(
    "INSERT INTO fiche_collectes (organization_id,key,label,fields) VALUES ($1,$2,$3,$4::jsonb) RETURNING id",
    [organizationId, definition.key, definition.label, JSON.stringify(definition.fields)],
  );
  return {
    organizationId,
    linkId: await link(organizationId, name),
    channelId: "page",
    modelId: result.rows[0]!.id,
    modelVersion: 1,
    selection: { mode: "all" },
  };
}
async function create(
  name: string,
  data: Record<string, unknown>,
  options: { owner?: SearchScope; mode?: "global" | "restricted" | "none"; links?: string[] } = {},
) {
  const owner = options.owner ?? scope;
  const row = await pgFicheRepository(pool).create(owner.organizationId, {
    conversationId: null,
    prospectId: null,
    createdBy: null,
    definition,
    ficheCollecteId: owner.modelId,
    data,
    scopeMode: options.mode ?? "global",
    chatLinkIds: options.links ?? [],
  });
  ids[name] = row.id;
}
const planFor = (condition: unknown, filters: unknown[] = []) => ({
  version: 1,
  filters,
  strategies: [{ id: "q1", priority: 3, all: [condition] }],
});
function validated(raw: unknown) {
  const result = validateSearchPlan(JSON.stringify(raw), catalog);
  if (!result.ok || result.errors.length) throw new Error("Invalid fixture plan");
  return result.plan;
}
async function run(
  raw: unknown,
  selectedScope = scope,
  maxCandidates = 40,
  mode: "combined" | "separate" = "combined",
) {
  const plan = validated(raw);
  const compiled = compileSearchPlan({ plan, catalog, scope: selectedScope, maxCandidates, mode });
  if (!compiled.ok) throw new Error("Compilation failed");
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '2s'");
    const candidates: { recordId: string; score: number }[] = [];
    const hits: { recordId: string; strategyId: string }[] = [];
    for (const query of compiled.queries) {
      const result = await client.query<{ record_id: string; score: number }>(query.text, [
        ...query.values,
      ]);
      for (const row of result.rows) {
        expect(Object.keys(row).sort()).toEqual(["record_id", "score"]);
        if (query.strategyId !== undefined)
          hits.push({ recordId: row.record_id, strategyId: query.strategyId });
        else candidates.push({ recordId: row.record_id, score: row.score });
      }
    }
    await client.query("COMMIT");
    return mode === "combined" ? candidates : mergeSearchCandidates(plan, hits, maxCandidates);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
const expectedIds = (...names: string[]) => names.map((name) => ids[name]!).sort();
const actualIds = (rows: { recordId: string }[]) => rows.map((row) => row.recordId).sort();
const textMatch = (mode: string, terms: string[]) => ({ field: "f1", op: "match", mode, terms });

beforeAll(async () => {
  pool = await setupDb();
  scope = await makeScope("search-v2-a");
  foreignScope = await makeScope("search-v2-b");
  otherLink = await link(scope.organizationId, "search-v2-other-link");
  await create("word", { nom: "BASKET sport", prix: 100 });
  await create("prefix", { nom: "basketball", prix: 90 });
  await create("phrase", { nom: "Chaussures de sport", prix: 150 });
  await create("literal", { nom: String.raw`O'Reilly 100%_ .* [x] \1`, prix: 0 });
  await create("accent", { nom: "hébergement", prix: 25.5 });
  await create("old-number", { nom: "basket", prix: "100" });
  await create("wrong-types", { nom: { secret: "basket" }, prix: { invalid: true } });
  await create("nulls", { nom: null, prix: null });
  await create("missing", {});
  await create("empty", { nom: "", prix: false });
  await create("foreign", { nom: "basket", prix: 100 }, { owner: foreignScope });
  await create("denied", { nom: "basket", prix: 100 }, { mode: "none" });
  await create(
    "other-link",
    { nom: "basket", prix: 100 },
    { mode: "restricted", links: [otherLink] },
  );
  await create("archived", { nom: "basket", prix: 100 });
  await pgFicheRepository(pool).setArchivee(scope.organizationId, ids.archived!, true);
});
afterAll(async () => {
  if (pool) await pool.end();
});

describe("Search V2 : SQL compilé sur PostgreSQL", () => {
  it("respecte les limites de mots, le préfixe, la phrase et la valeur entière", async () => {
    expect(actualIds(await run(planFor(textMatch("whole_word", ["basket"]))))).toEqual(
      expectedIds("word", "old-number"),
    );
    expect(actualIds(await run(planFor(textMatch("prefix", ["basket"]))))).toEqual(
      expectedIds("word", "prefix", "old-number"),
    );
    expect(actualIds(await run(planFor(textMatch("exact", ["basket"]))))).toEqual(
      expectedIds("old-number"),
    );
    expect(actualIds(await run(planFor(textMatch("phrase", ["chaussures de sport"]))))).toEqual(
      expectedIds("phrase"),
    );
  });
  it("traite les caractères spéciaux comme littéraux et conserve les accents", async () => {
    for (const term of ["O'Reilly", "100%_", ".*", "[x]", String.raw`\1`]) {
      expect(actualIds(await run(planFor(textMatch("substring", [term]))))).toEqual(
        expectedIds("literal"),
      );
    }
    expect(actualIds(await run(planFor(textMatch("substring", ["hébergement"]))))).toEqual(
      expectedIds("accent"),
    );
    expect(await run(planFor(textMatch("substring", ["hebergement"])))).toEqual([]);
  });
  it("ne compare que les nombres JSON et exclut les types historiques incorrects", async () => {
    expect(actualIds(await run(planFor({ field: "f2", op: "between", min: 0, max: 100 })))).toEqual(
      expectedIds("word", "prefix", "literal", "accent"),
    );
    expect(actualIds(await run(planFor({ field: "f2", op: "in", values: [0, 100] })))).toEqual(
      expectedIds("word", "literal"),
    );
    expect(actualIds(await run(planFor({ field: "f2", op: "exists" })))).toEqual(
      expectedIds("word", "prefix", "phrase", "literal", "accent"),
    );
    expect(actualIds(await run(planFor({ field: "f1", op: "exists" })))).toEqual(
      expectedIds("word", "prefix", "phrase", "literal", "accent", "old-number"),
    );
    expect(await run(planFor({ field: "f1", op: "eq", value: "basket sport" }))).toEqual([]);
  });
  it("applique les filtres communs et retrouve le même score sans troncature locale", async () => {
    const raw = {
      version: 1,
      filters: [{ field: "f2", op: "lt", value: 150 }],
      strategies: [
        { id: "q1", priority: 3, all: [textMatch("prefix", ["basket"])] },
        { id: "q2", priority: 2, all: [textMatch("whole_word", ["sport"])] },
      ],
    };
    const combined = await run(raw);
    expect(combined).toEqual([
      { recordId: ids.word, score: 5 },
      { recordId: ids.prefix, score: 3 },
    ]);
    expect(await run(raw, scope, 40, "separate")).toEqual(combined);
    expect(await run(raw, scope, 1)).toEqual(combined.slice(0, 1));
  });
  it("ne laisse passer ni sélection vide, ni lien étranger, ni modèle étranger, ni révision obsolète", async () => {
    const raw = planFor(textMatch("whole_word", ["basket"]));
    for (const invalid of [
      { ...scope, selection: { mode: "selected", ids: [] } as const },
      { ...scope, linkId: foreignScope.linkId },
      { ...scope, modelId: foreignScope.modelId },
      { ...scope, modelVersion: 2 },
      { ...scope, selection: { mode: "selected", ids: [ids.foreign!] } as const },
    ])
      expect(await run(raw, invalid)).toEqual([]);
    expect(
      actualIds(await run(raw, { ...scope, selection: { mode: "selected", ids: [ids.word!] } })),
    ).toEqual(expectedIds("word"));
  });
});
