import { describe, expect, it } from "vitest";
import { AiQuotaExceededError } from "@/application/errors";
import type { AiCompletionInput } from "@/application/ports/ai-client";
import type {
  SearchExecutionResult,
  SearchReadContext,
  SearchV2Reader,
} from "@/application/ports/search-v2-reader";
import { fallbackAiClient } from "@/application/use-cases/ai/with-fallback";
import { executeSearchV2 } from "@/application/use-cases/fiches/retrieval/search-v2/execute-search-v2";
import type { Fiche } from "@/domain/entities/fiche";
import { buildSearchCatalog, observeSearchCatalog } from "@/domain/search-v2/search-catalog";
import type { ValidatedSearchPlan } from "@/domain/search-v2/search-plan";

const identity = {
  organizationId: "tenant-private",
  linkId: "link-private",
  conversationId: "conversation-private",
  configId: "config-private",
  channelId: "page" as const,
  modelId: "model-private",
};
const catalog = buildSearchCatalog(
  [
    { name: "internal_name", label: "Nom", type: "text", required: true },
    { name: "internal_price", label: "Prix", type: "number", required: false },
    { name: "private_field", label: "Secret", type: "text", required: false },
  ],
  [{ name: "internal_name" }, { name: "internal_price" }, { name: "private_field" }],
  {
    enabled: true,
    mode: "all",
    ficheIds: [],
    fieldUsage: { internal_name: "context", internal_price: "context", private_field: "excluded" },
  },
);
const context: SearchReadContext = {
  catalog,
  maxCandidates: 4,
  maxResults: 2,
  observation: {
    modelLabel: "Catalogue",
    description: "Description",
    intent: "Vendre",
    fields: observeSearchCatalog(catalog),
    samples: [],
    maxCandidates: 4,
  },
};
const price = { field: "f2", op: "lt", value: 150000 };
const q1 = {
  id: "q1",
  priority: 3,
  all: [{ field: "f1", op: "match", mode: "whole_word", terms: ["basket"] }],
};
const q2 = {
  id: "q2",
  priority: 2,
  all: [{ field: "f1", op: "match", mode: "whole_word", terms: ["kiraro"] }],
};
const bad = { ...q2, all: [{ ...q2.all[0], field: "secret" }] };
const encode = (strategies: unknown[], filters: unknown[] = [price]) =>
  JSON.stringify({ version: 1, filters, strategies });
const record = (id: string): Fiche => ({
  id,
  organizationId: identity.organizationId,
  conversationId: null,
  prospectId: null,
  createdBy: null,
  archivee: false,
  data: { internal_name: id },
  createdAt: "2026-12-06",
});
const batch = (...candidates: { recordId: string; score: number }[]): SearchExecutionResult => ({
  ok: true,
  value: { candidates },
});
function fixture(
  responses: (string | Error)[],
  results: SearchExecutionResult[] = [batch({ recordId: "a", score: 3 })],
) {
  const prompts: AiCompletionInput[] = [];
  const plans: ValidatedSearchPlan[] = [];
  const hydrated: string[][] = [];
  const observed: unknown[] = [];
  const usage: string[] = [];
  const reader: SearchV2Reader = {
    async observe(id, approval) {
      observed.push({ id, approval });
      return { ok: true, value: context };
    },
    async recheck(ctx) {
      expect(ctx).toBe(context);
      return { ok: true, value: undefined };
    },
    async search(ctx, plan, mode) {
      expect(ctx).toBe(context);
      expect(mode).toBe("combined");
      plans.push(plan);
      const result = results.shift();
      if (!result) throw new Error("unexpected search");
      return result;
    },
    async hydrate(ctx, batches, ids) {
      expect(ctx).toBe(context);
      expect(batches.length > 0).toBe(true);
      hydrated.push([...ids]);
      return { ok: true, value: ids.map(record) };
    },
  };
  const deps = {
    ai: {
      async complete(input: AiCompletionInput) {
        prompts.push(input);
        const answer = responses.shift();
        if (answer instanceof Error) throw answer;
        if (answer === undefined) throw new Error("unexpected completion");
        await input.onUsage?.({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
        return answer;
      },
    },
    createReader: (_signal: AbortSignal) => reader,
    onUsage: (operation: string) => {
      usage.push(operation);
    },
  };
  const run = (signal?: AbortSignal) =>
    executeSearchV2(deps, {
      identity,
      question: "Mitady kiraro sport latsaky ny 150000 Ar",
      ...(signal === undefined ? {} : { signal }),
    });
  return { reader, deps, prompts, plans, hydrated, observed, usage, run };
}

describe("Search V2 — orchestration bornée", () => {
  it("observe, planifie une fois, ne transmet ni IDs ni clés internes et hydrate dans l'ordre", async () => {
    const f = fixture(
      [encode([q1])],
      [
        batch(
          { recordId: "b", score: 2 },
          { recordId: "a", score: 3 },
          { recordId: "c", score: 1 },
        ),
      ],
    );
    const r = await f.run();
    expect(r.status).toBe("ok");
    expect(r.aiCalls).toBe(1);
    expect(f.hydrated).toEqual([["a", "b"]]);
    const prompt = f.prompts[0];
    expect(prompt?.singleAttempt).toBe(true);
    expect(prompt?.structured).toBe(true);
    expect(prompt?.tools).toBeUndefined();
    expect(prompt?.maxTokens).toBe(1600);
    const sent = prompt?.messages[0]?.content ?? "";
    for (const value of [
      ...Object.values(identity).filter((x) => x !== "page"),
      "internal_name",
      "internal_price",
      "private_field",
    ])
      expect(sent.includes(value)).toBe(false);
    expect(f.usage).toEqual(["search_v2_plan"]);
  });
  it("ne lance aucun appel IA sans autorisation", async () => {
    const f = fixture([]);
    f.reader.observe = async () => ({ ok: false, code: "UNAUTHORIZED" });
    expect(await f.run()).toEqual({
      status: "failed",
      records: [],
      aiCalls: 0,
      code: "UNAUTHORIZED",
    });
  });
  it("ne lance aucun appel IA sans champs", async () => {
    const f = fixture([]);
    f.reader.observe = async () => ({ ok: true, value: { ...context, catalog: [] } });
    expect((await f.run()).code).toBe("NO_SEARCH_FIELDS");
    expect(f.prompts.length).toBe(0);
  });
  it("ne réessaie pas un résultat vide", async () => {
    const f = fixture([encode([q1])], [batch()]);
    expect(await f.run()).toEqual({ status: "empty", records: [], aiCalls: 1 });
    expect(f.hydrated).toEqual([]);
  });
  it("répare un JSON invalide une seule fois", async () => {
    const f = fixture(["{", encode([q1])]);
    const r = await f.run();
    expect(r.status).toBe("ok");
    expect(r.aiCalls).toBe(2);
    expect(f.plans.length).toBe(1);
    expect(f.usage).toEqual(["search_v2_plan", "search_v2_repair"]);
    expect(f.prompts[1]?.messages[0]?.content).toContain("INVALID_JSON");
  });
  it("conserve les stratégies réussies et fusionne les lots corrigés sans replay", async () => {
    const f = fixture(
      [encode([q1, bad]), encode([q2])],
      [
        batch({ recordId: "a", score: 3 }, { recordId: "b", score: 3 }),
        batch({ recordId: "b", score: 2 }),
      ],
    );
    expect((await f.run()).status).toBe("ok");
    expect(f.plans.map((p) => p.strategies.map((s) => s.id))).toEqual([["q1"], ["q2"]]);
    expect(f.hydrated).toEqual([["b", "a"]]);
    expect(f.prompts[1]?.messages[0]?.content).toContain("UNKNOWN_FIELD");
  });
  it("refuse de supprimer ou modifier un filtre déjà valide, même sans stratégie valide", async () => {
    for (const filters of [[], [{ ...price, value: 200000 }]]) {
      const f = fixture([encode([bad]), encode([q2], filters)], []);
      expect((await f.run()).status).toBe("failed");
      expect(f.plans.length).toBe(0);
      expect(f.prompts.length).toBe(2);
    }
  });
  it("conserve aussi les filtres valides d'un ensemble partiellement invalide", async () => {
    const f = fixture(
      [encode([q1], [price, { field: "f2", op: "gte", value: "100" }]), encode([q1], [price])],
      [],
    );
    expect((await f.run()).status).toBe("failed");
    expect(f.plans.length).toBe(0);
  });
  it("refuse un ensemble de filtres au-delà du plafond sans en supprimer", async () => {
    const f = fixture([encode([q1], Array(6).fill(price)), encode([q1], [])]);
    expect((await f.run()).code).toBe("INVALID_PLAN");
    expect(f.prompts.length).toBe(1);
    expect(f.plans.length).toBe(0);
  });
  it("répare un filtre invalide avant tout SELECT, sans retirer le filtre valide", async () => {
    const f = fixture([
      encode([q1], [price, { field: "f2", op: "gte", value: "100" }]),
      encode([q1], [price, { field: "f2", op: "gte", value: 100 }]),
    ]);
    expect((await f.run()).status).toBe("ok");
    expect(f.plans.length).toBe(1);
    expect(f.plans[0]?.filters.length).toBe(2);
  });
  it("refuse de remplacer une stratégie réussie ou de la dupliquer sémantiquement", async () => {
    for (const correction of [
      encode([q1]),
      encode([{ ...q1, id: "q2" }]),
      encode([{ ...q2, id: "q3" }]),
    ]) {
      const f = fixture([encode([q1, bad]), correction]);
      expect((await f.run()).status).toBe("degraded");
      expect(f.plans.length).toBe(1);
      expect(f.hydrated).toEqual([["a"]]);
    }
  });
  it("répare les erreurs de compilation ciblées et conserve les stratégies non exécutées", async () => {
    const corrected = {
      ...q2,
      all: [{ field: "f1", op: "match", mode: "substring", terms: ["kiraro"] }],
    };
    const g = fixture(
      [encode([q2, q1]), encode([corrected])],
      [
        {
          ok: false,
          code: "INVALID_PLAN",
          errors: [{ code: "INVALID_PATTERN", section: "strategies", index: 1 }],
        },
        batch({ recordId: "a", score: 3 }),
      ],
    );
    expect((await g.run()).status).toBe("ok");
    expect(g.plans.map((p) => p.strategies.map((s) => s.id))).toEqual([
      ["q1", "q2"],
      ["q1", "q2"],
    ]);
    expect(g.prompts[1]?.messages[0]?.content).toContain('"index":0');
  });
  it("ne transmet plus le catalogue lors d'une révocation avant correction", async () => {
    const f = fixture([encode([q1, bad]), encode([q2])]);
    f.reader.recheck = async () => ({ ok: false, code: "STALE_SCOPE" });
    expect((await f.run()).code).toBe("STALE_SCOPE");
    expect(f.prompts.length).toBe(1);
    expect(f.hydrated).toEqual([]);
  });
  it("abandonne les résultats partiels si la deuxième recherche est refusée", async () => {
    const f = fixture(
      [encode([q1, bad]), encode([q2])],
      [batch({ recordId: "a", score: 3 }), { ok: false, code: "STALE_SCOPE" }],
    );
    expect((await f.run()).code).toBe("STALE_SCOPE");
    expect(f.hydrated).toEqual([]);
  });
  it("ne retente ni panne DB, ni quota IA, ni erreur de fournisseur", async () => {
    const db = fixture([encode([q1])], [{ ok: false, code: "DB_ERROR" }]);
    expect((await db.run()).code).toBe("DB_ERROR");
    expect(db.prompts.length).toBe(1);
    for (const [error, code] of [
      [new AiQuotaExceededError(), "AI_QUOTA"],
      [new Error("private provider error"), "AI_FAILED"],
    ] as const) {
      const f = fixture([error]);
      expect((await f.run()).code).toBe(code);
      expect(f.prompts.length).toBe(1);
      expect(f.plans.length).toBe(0);
    }
  });
  it("ne réessaie pas un refus fournisseur ou une sortie tronquée", async () => {
    for (const reason of ["content_filter", "length", "tool_calls"]) {
      const f = fixture([]);
      f.deps.ai.complete = async (input) => {
        f.prompts.push(input);
        input.onFinishReason?.(reason);
        return encode([q1]);
      };
      expect((await f.run()).code).toBe("AI_FAILED");
      expect(f.prompts.length).toBe(1);
      expect(f.plans.length).toBe(0);
    }
  });
  it("arrête la correction après la deuxième sortie invalide", async () => {
    const f = fixture(["{", "{"]);
    expect((await f.run()).status).toBe("failed");
    expect(f.prompts.length).toBe(2);
    expect(f.plans.length).toBe(0);
  });
  it("annule un fournisseur en attente et ignore une réponse tardive", async () => {
    const f = fixture([]);
    const abort = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    let resolveAi!: (answer: string) => void;
    f.deps.ai.complete = async (input) => {
      f.prompts.push(input);
      started();
      return new Promise<string>((resolve) => {
        resolveAi = resolve;
      });
    };
    const pending = f.run(abort.signal);
    await ready;
    abort.abort();
    expect((await pending).code).toBe("ABORTED");
    expect(f.prompts[0]?.signal?.aborted).toBe(true);
    resolveAi(encode([q1]));
    await Promise.resolve();
    expect(f.plans.length).toBe(0);
  });
  it("ne rejoue pas la chaîne de fournisseurs en singleAttempt", async () => {
    let calls = 0;
    const ai = fallbackAiClient([
      {
        label: "a",
        client: {
          async complete() {
            calls++;
            throw new Error("unavailable");
          },
        },
      },
      {
        label: "b",
        client: {
          async complete() {
            calls++;
            return "ok";
          },
        },
      },
    ]);
    await expect(ai.complete({ system: "s", messages: [], singleAttempt: true })).rejects.toThrow(
      "unavailable",
    );
    expect(calls).toBe(1);
    expect(await ai.complete({ system: "s", messages: [] })).toBe("ok");
    expect(calls).toBe(3);
  });
});
