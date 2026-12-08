import { describe, expect, it } from "vitest";
import { buildMissionRuntimePlan } from "@/application/use-cases/chat/runtime-plan";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { ChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";

function config(mission: ChatbotConfig["mission"], info: ChatbotInformationSources): ChatbotConfig {
  return { mission, informationSources: info } as ChatbotConfig;
}
function sources(patch: Partial<ChatbotInformationSources> = {}): ChatbotInformationSources {
  return { ...defaultChatbotInformationSources(), ...patch };
}

describe("plan runtime — sources unifiées", () => {
  const enabled = { enabled: true, mode: "all" as const, ficheIds: [] };
  it("collect ne planifie ni analyseur ni source", () => {
    expect(
      buildMissionRuntimePlan(
        config("collect", sources({ dataSources: { models: { produit: enabled } } })),
      ),
    ).toEqual({ kind: "collect" });
  });
  it("inform utilise une seule capacité même avec plusieurs modèles", () => {
    const s = sources({ dataSources: { models: { produit: enabled, document: enabled } } });
    expect(buildMissionRuntimePlan(config("inform", s))).toEqual({
      kind: "inform",
      sources: ["data"],
    });
  });
  it("une configuration unifiée vide ignore les flags historiques", () => {
    const s = sources({ dataSources: { models: {} } });
    s.connaissances.enabled = true;
    s.medias.enabled = true;
    expect(buildMissionRuntimePlan(config("inform", s))).toEqual({ kind: "inform", sources: [] });
  });
  it("un modèle désactivé ne déclenche pas de récupération", () => {
    const s = sources({ dataSources: { models: { produit: { ...enabled, enabled: false } } } });
    expect(buildMissionRuntimePlan(config("inform", s))).toEqual({ kind: "inform", sources: [] });
  });
  it("hybrid conserve le routage d'intention avec data", () => {
    const s = sources({ dataSources: { models: { produit: enabled } } });
    expect(buildMissionRuntimePlan(config("hybrid", s))).toEqual({
      kind: "hybrid",
      sources: ["data"],
    });
  });
  it.each(["collect", "inform", "hybrid"] as const)(
    "refuse une mission historique (%s)",
    (mission) => {
      try {
        buildMissionRuntimePlan(config(mission, sources()));
        throw new Error("Configuration historique acceptée");
      } catch (error) {
        expect(error).toMatchObject({ status: 503, code: "LEGACY_CONFIGURATION_NOT_MIGRATED" });
      }
    },
  );
});
