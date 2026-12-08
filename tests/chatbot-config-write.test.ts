import { describe, expect, it } from "vitest";
import {
  parseChatbotConfig,
  parseChatbotConfigForPersistence,
} from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";

const historical = {
  mission: "inform",
  systemPrompt: "x",
  simple: {
    role: "assistant",
    objective: "",
    language: { mode: "auto" },
    tone: "",
    guardrails: [],
    extraInstructions: "",
  },
  fiches: [],
  informationSources: {
    ...defaultChatbotInformationSources(),
    connaissances: { enabled: true, selection: { mode: "all", ids: [] }, maxEntries: 40 },
  },
};
const unifiedEmpty = {
  ...historical,
  informationSources: { dataSources: { models: {} } },
};

describe("frontière d'écriture des configurations chatbot", () => {
  it("continue de lire une configuration historique pour les outils de migration", () => {
    expect(parseChatbotConfig(historical).ok).toBe(true);
  });
  it("refuse de persister une configuration historique", () => {
    const parsed = parseChatbotConfigForPersistence(historical);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.join(" ")).toMatch(/dataSources\.models/);
  });
  it("accepte une configuration unifiée vide sans la convertir en all", () => {
    const parsed = parseChatbotConfigForPersistence(unifiedEmpty);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.informationSources?.dataSources?.models).toEqual({});
      expect(parsed.value.dataSelection).toEqual({
        mode: "selected",
        connaissanceIds: [],
        mediaIds: [],
      });
    }
  });
});
