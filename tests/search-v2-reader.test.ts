import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { SearchReadContext, SearchReadResult } from "@/application/ports/search-v2-reader";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import { pgSearchV2Reader } from "@/infrastructure/db/search-v2/reader";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const identity = {
  organizationId: uuid(1),
  linkId: uuid(2),
  conversationId: uuid(3),
  configId: uuid(4),
  modelId: uuid(5),
  channelId: "page" as const,
};
const recordId = uuid(6);
function unwrap<T>(result: SearchReadResult<T>): T {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}
function fixture() {
  const calls: { text: string; values: unknown[] }[] = [];
  const authorization = {
    model_key: "products",
    model_version: 1,
    label: "Catalogue",
    description: "",
    intent: "",
    fields: [
      { name: "nom", type: "text", label: "Nom" },
      { name: "prix", type: "number", label: "Prix" },
      { name: "secret", type: "text", label: "Secret" },
    ],
    retrieval: {
      mode: "search_v2",
      indexFields: [{ name: "nom" }, { name: "prix" }, { name: "secret" }],
      maxResults: 5,
      maxCandidates: 40,
    },
    information_sources: {
      dataSources: {
        models: {
          products: {
            enabled: true,
            mode: "all",
            ficheIds: [],
            fieldUsage: { nom: "context", prix: "context", secret: "excluded" },
          },
        },
      },
    },
  };
  const client = {
    query: async (text: string, values: unknown[] = []) => {
      calls.push({ text, values });
      let rows: unknown[] = [];
      if (text.includes("FROM organizations o")) rows = [authorization];
      else if (text.includes("WITH scored AS")) rows = [{ record_id: recordId, score: 3 }];
      else if (text.includes("WITH projected AS"))
        rows = [
          {
            id: recordId,
            organization_id: identity.organizationId,
            fiche_collecte_id: identity.modelId,
            legacy_id: null,
            legacy_kind: null,
            created_at: new Date(),
            conversation_id: null,
            prospect_id: null,
            created_by: null,
            oversized: false,
            data: { nom: "basket", prix: 100 },
          },
        ];
      else if (text.includes("WITH sampled AS"))
        rows = [
          { field: "nom", value: "basket" },
          { field: "nom", value: "client@example.com" },
          { field: "secret", value: "secret" },
        ];
      return { rows, rowCount: rows.length };
    },
    release() {},
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return { calls, authorization, reader: pgSearchV2Reader(pool) };
}
const filter = { field: "f2", op: "lt", value: 200 };
function plan(context: SearchReadContext, filters: unknown[] = [filter]) {
  const result = validateSearchPlan(
    JSON.stringify({
      version: 1,
      filters,
      strategies: [
        {
          id: "q1",
          priority: 3,
          all: [{ field: "f1", op: "match", mode: "whole_word", terms: ["basket"] }],
        },
      ],
    }),
    context.catalog,
  );
  if (!result.ok) throw new Error("Invalid fixture");
  return result.plan;
}

describe("Search V2: orchestration du lecteur (double DB, pas preuve d'isolation SQL)", () => {
  it("relit les droits avant recherche et hydratation, sans échantillon implicite", async () => {
    const { reader, calls } = fixture();
    const context = unwrap(await reader.observe(identity));
    expect(context.catalog.map((f) => f.name)).toEqual(["nom", "prix"]);
    expect(context.observation.samples).toEqual([]);
    const result = await reader.search(context, plan(context));
    if (!result.ok) throw new Error(result.code);
    const records = unwrap(await reader.hydrate(context, [result.value], [recordId]));
    expect(records.map((r) => r.data)).toEqual([{ nom: "basket", prix: 100 }]);
    expect(calls.filter(({ text }) => text.includes("FROM organizations o")).length).toBe(3);
    expect(calls.some(({ text }) => text.includes("WITH sampled AS"))).toBe(false);
    const hydration = calls.find(({ text }) => text.includes("WITH projected AS"));
    expect(hydration?.values.includes(200)).toBe(true);
    expect(hydration?.text.includes("fiches.id = ANY")).toBe(true);
  });
  it("revérifie le catalogue avant la correction sans requête candidate", async () => {
    const { reader, calls, authorization } = fixture();
    const context = unwrap(await reader.observe(identity));
    authorization.model_version++;
    expect(await reader.recheck(context)).toEqual({ ok: false, code: "STALE_SCOPE" });
    expect(calls.filter(({ text }) => text.includes("FROM organizations o")).length).toBe(2);
    expect(calls.some(({ text }) => text.includes("WITH scored AS"))).toBe(false);
  });
  it("borne la revalidation préalable à une seule correction", async () => {
    const { reader } = fixture();
    const context = unwrap(await reader.observe(identity));
    expect((await reader.recheck(context)).ok).toBe(true);
    expect(await reader.recheck(context)).toEqual({ ok: false, code: "INVALID_BUDGET" });
  });
  it("exclut une politique modifiée sans exécuter le SELECT candidat", async () => {
    const { reader, calls, authorization } = fixture();
    const context = unwrap(await reader.observe(identity));
    authorization.model_version++;
    expect(await reader.search(context, plan(context))).toEqual({ ok: false, code: "STALE_SCOPE" });
    expect(calls.some(({ text }) => text.includes("WITH scored AS"))).toBe(false);
  });
  it("refuse une correction qui retire un filtre obligatoire", async () => {
    const { reader, calls } = fixture();
    const context = unwrap(await reader.observe(identity));
    expect((await reader.search(context, plan(context))).ok).toBe(true);
    expect(await reader.search(context, plan(context, []))).toEqual({
      ok: false,
      code: "INVALID_CANDIDATES",
    });
    expect(calls.filter(({ text }) => text.includes("WITH scored AS")).length).toBe(1);
  });
  it("ne permet pas de substituer un catalogue/contexte ou de forger un lot", async () => {
    const first = fixture();
    const context = unwrap(await first.reader.observe(identity));
    expect(await first.reader.search({ ...context }, plan(context))).toEqual({
      ok: false,
      code: "STALE_SCOPE",
    });
    const second = fixture();
    const real = unwrap(await second.reader.observe(identity));
    const batch = await second.reader.search(real, plan(real));
    if (!batch.ok) throw new Error(batch.code);
    expect(
      await second.reader.hydrate(real, [{ candidates: batch.value.candidates }], [recordId]),
    ).toEqual({ ok: false, code: "INVALID_CANDIDATES" });
  });
  it("échantillonne uniquement les champs approuvés et ignore les valeurs suspectes", async () => {
    const { reader } = fixture();
    const context = unwrap(
      await reader.observe(identity, {
        organizationId: identity.organizationId,
        modelId: identity.modelId,
        providerApproved: true,
        fields: ["nom", "secret"],
      }),
    );
    expect(context.observation.samples).toEqual([{ field: "f1", values: ["basket"] }]);
  });
});
