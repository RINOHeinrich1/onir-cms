import { describe, expect, it } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import { analyzeChatbotIntent } from "@/application/use-cases/chat/intent-analysis";
import type { ChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";

function sources(): ChatbotInformationSources {
  const value = defaultChatbotInformationSources();
  value.dataSources = {
    models: {
      produit: { enabled: true, mode: "all", ficheIds: [] },
      document: { enabled: true, mode: "all", ficheIds: [] },
    },
  };
  return value;
}
function aiReturning(raw: string): AiClient {
  return { complete: async () => raw } as unknown as AiClient;
}
const input = {
  ai: aiReturning("{}"),
  message: "Bonjour",
  history: [],
  mission: "inform" as const,
  sources: sources(),
  allowedSources: ["data" as const],
  collectionActive: false,
};

describe("analyse d'intention", () => {
  it("route une demande mixte vers la seule capacité data, sans doublon", async () => {
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      ai: aiReturning(
        JSON.stringify({
          intent: "inform",
          confidence: 0.95,
          needsSources: true,
          sources: [
            { source: "data", query: "contact MandamPro et hôtels Madagascar" },
            { source: "data", query: "doublon" },
            { source: "medias", query: "ancien" },
          ],
        }),
      ),
    });
    expect(result.intent).toBe("inform");
    expect(result.sources).toEqual([
      { source: "data", query: "contact MandamPro et hôtels Madagascar" },
    ]);
  });

  it("ignore une source non active", async () => {
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      ai: aiReturning(
        JSON.stringify({
          intent: "inform",
          confidence: 0.9,
          needsSources: true,
          sources: [{ source: "medias", query: "x" }],
        }),
      ),
    });
    expect(result.sources).toEqual([]);
  });

  it("refuse data si aucune capacité n'est activée", async () => {
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: [],
      ai: aiReturning(
        JSON.stringify({
          intent: "inform",
          confidence: 1,
          needsSources: true,
          sources: [{ source: "data", query: "x" }],
        }),
      ),
    });
    expect(result.intent).toBe("clarify");
    expect(result.sources).toEqual([]);
  });

  it("nettoie les sources si needsSources=false", async () => {
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      ai: aiReturning(
        JSON.stringify({
          intent: "inform",
          confidence: 0.9,
          needsSources: false,
          sources: [{ source: "data", query: "x" }],
        }),
      ),
    });
    expect(result.sources).toEqual([]);
  });

  it("refuse collect quand la mission est inform", async () => {
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      ai: aiReturning(
        JSON.stringify({
          intent: "collect",
          confidence: 0.9,
          needsSources: true,
          sources: [{ source: "data", query: "x" }],
        }),
      ),
    });
    expect(result.intent).toBe("clarify");
  });

  it("retombe sur les sources actives si le JSON est invalide", async () => {
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      ai: aiReturning("pas du json"),
    });
    expect(result.fallback).toBe(true);
    expect(result.sources).toEqual([{ source: "data", query: input.message }]);
  });
});

describe("construction du prompt de routage", () => {
  it("ajoute explicitResourceRequest et deferredModelKeys seulement si des modèles sont éligibles", async () => {
    let captured = "";
    const result = await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      deferredEligibleModels: ["photos"],
      ai: {
        complete: async ({ system }: { system: string }) => {
          captured = system;
          return JSON.stringify({
            intent: "inform",
            confidence: 0.99,
            needsSources: true,
            sources: [{ source: "data", query: "x" }],
            explicitResourceRequest: false,
            deferredModelKeys: ["photos"],
          });
        },
      } as never,
    });
    expect(result.deferredModelKeys).toEqual(["photos"]);
    expect(captured).toContain("explicitResourceRequest");
    expect(captured).toContain("deferredModelKeys");
  });
  it("n'ajoute pas les propriétés différées sans modèle éligible", async () => {
    let captured = "";
    await analyzeChatbotIntent({
      ...input,
      allowedSources: ["data"],
      ai: {
        complete: async ({ system }: { system: string }) => {
          captured = system;
          return JSON.stringify({
            intent: "inform",
            confidence: 0.9,
            needsSources: false,
            sources: [],
          });
        },
      } as never,
    });
    expect(captured).not.toContain("explicitResourceRequest");
    expect(captured).not.toContain("deferredModelKeys");
  });
});
