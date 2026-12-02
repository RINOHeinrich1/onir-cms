import { describe, expect, it } from "vitest";
import { addTokenUsage, emptyTokenUsage } from "@/application/use-cases/ai/token-usage";

describe("agrégation des tokens", () => {
  it("additionne les usages fournisseur", () => {
    const first = addTokenUsage(emptyTokenUsage(), {
      promptTokens: 10,
      completionTokens: 4,
      totalTokens: 14,
    });
    const second = addTokenUsage(first, {
      promptTokens: 20,
      completionTokens: 6,
      totalTokens: 26,
    });
    expect(second).toEqual({ promptTokens: 30, completionTokens: 10, totalTokens: 40 });
  });
});
