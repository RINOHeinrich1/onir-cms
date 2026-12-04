import { describe, expect, it } from "vitest";
import {
  defaultChatbotInformationSources,
  missionSourceLabels,
  parseChatbotInformationSources,
} from "@/domain/entities/chatbot-information";

describe("sources d'information du chatbot", () => {
  it("ignore les anciens libellés et usages des connaissances et médias", () => {
    const defaults = defaultChatbotInformationSources();
    const parsed = parseChatbotInformationSources({
      ...defaults,
      connaissances: {
        ...defaults.connaissances,
        label: "Ancien libellé",
        usageHint: "Ancien usage",
      },
      medias: {
        ...defaults.medias,
        label: "Ancien média",
        usageHint: "Ancien usage média",
      },
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.connaissances).not.toHaveProperty("label");
    expect(parsed.value.connaissances).not.toHaveProperty("usageHint");
    expect(parsed.value.medias).not.toHaveProperty("label");
    expect(parsed.value.medias).not.toHaveProperty("usageHint");
  });

  it("utilise des descriptions serveur fixes pour connaissances et médias", () => {
    const sources = defaultChatbotInformationSources();
    sources.connaissances.enabled = true;
    sources.medias.enabled = true;

    const labels = missionSourceLabels(sources);
    expect(labels).toContain("- connaissances : base de connaissances interne");
    expect(labels).toContain("- médias : photos et liens internes");
  });
});

describe("sources par modèle", () => {
  it("normalise les restrictions et conserve l'absence de bloc", () => {
    expect(parseChatbotInformationSources({}).ok).toBe(true);
    const parsed = parseChatbotInformationSources({
      modelSources: {
        connaissances: { enabled: true, mode: "selected", ficheIds: ["f1", "f1"] },
        photos: { enabled: false },
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.modelSources?.connaissances).toEqual({
      enabled: true,
      mode: "selected",
      ficheIds: ["f1"],
    });
    expect(parsed.value.modelSources?.photos).toEqual({
      enabled: false,
      mode: "all",
      ficheIds: [],
    });
    expect(parsed.value.modelSources?.liens).toEqual({
      enabled: true,
      mode: "all",
      ficheIds: [],
    });
  });
});

describe("sources de données unifiées", () => {
  it("normalise les modèles cochés et leurs fiches", () => {
    const parsed = parseChatbotInformationSources({
      dataSources: {
        models: {
          connaissances: { enabled: true, mode: "selected", ficheIds: ["f1", "f1"] },
          photos: { enabled: false },
        },
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.dataSources?.models.connaissances).toEqual({
      enabled: true,
      mode: "selected",
      ficheIds: ["f1"],
    });
    expect(parsed.value.dataSources?.models.photos).toEqual({
      enabled: false,
      mode: "all",
      ficheIds: [],
    });
  });
});
