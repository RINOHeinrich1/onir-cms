import { describe, expect, it, vi } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import { retrieveFicheIds } from "@/application/use-cases/fiches/retrieval/retrieve-fiches";

const index = {
  ai: {
    complete: async () => JSON.stringify({ ficheIds: ["index-fallback"] }),
  } satisfies AiClient,
  question: "Quels sont les horaires ?",
  candidates: [
    { id: "index-fallback", values: { titre: ["Horaires"] } },
    { id: "other", values: { titre: ["Tarifs"] } },
  ],
  fields: [{ name: "titre", label: "Titre" }],
};

describe("retrieveFicheIds — orchestration des stratégies", () => {
  it("mode index : passe par la sélection IA", async () => {
    const result = await retrieveFicheIds({
      mode: "index",
      search: vi.fn(async () => []),
      index,
    });
    expect(result).toEqual({
      ids: ["index-fallback"],
      strategy: "index",
      fallbackUsed: false,
    });
  });

  it("mode search : ne touche pas à l'index", async () => {
    const ai = { complete: vi.fn() } as unknown as AiClient;
    const result = await retrieveFicheIds({
      mode: "search",
      search: async () => ["search-1"],
      index: { ...index, ai },
    });
    expect(result).toEqual({ ids: ["search-1"], strategy: "search", fallbackUsed: false });
    expect(ai.complete).not.toHaveBeenCalled();
  });

  it("hybride : recherche prioritaire", async () => {
    const ai = { complete: vi.fn() } as unknown as AiClient;
    const result = await retrieveFicheIds({
      mode: "hybrid",
      search: async () => ["search-1"],
      index: { ...index, ai },
    });
    expect(result).toEqual({ ids: ["search-1"], strategy: "hybrid", fallbackUsed: false });
    expect(ai.complete).not.toHaveBeenCalled();
  });

  it("hybride : fallback index si la recherche est vide", async () => {
    const result = await retrieveFicheIds({ mode: "hybrid", search: async () => [], index });
    expect(result).toEqual({
      ids: ["index-fallback"],
      strategy: "hybrid",
      fallbackUsed: true,
    });
  });

  it("hybride : fallback index si la recherche échoue", async () => {
    const result = await retrieveFicheIds({
      mode: "hybrid",
      search: async () => {
        throw new Error("panne");
      },
      index,
    });
    expect(result.ids).toEqual(["index-fallback"]);
    expect(result.fallbackUsed).toBe(true);
  });

  it("search en échec retourne [] sans casser", async () => {
    const result = await retrieveFicheIds({
      mode: "search",
      search: async () => {
        throw new Error("panne");
      },
    });
    expect(result.ids).toEqual([]);
  });
  it("remonte une panne de recherche sans changer le contrat historique", async () => {
    const onFailure = vi.fn();
    const result = await retrieveFicheIds({
      mode: "search",
      search: async () => {
        throw new Error("panne");
      },
      onFailure,
    });
    expect(result.ids).toEqual([]);
    expect(onFailure).toHaveBeenCalledWith("search_failed");
  });
});
