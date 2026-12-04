import { describe, expect, it } from "vitest";
import {
  defaultChatbotInformationSources,
  initialExplicitFieldUsage,
  missionSourceLabels,
  parseChatbotInformationSources,
  resolveFieldUsage,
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

describe("politiques explicites des champs", () => {
  it("préserve les deux états historiques et donne priorité à fieldUsage", () => {
    const raw = {
      dataSources: {
        models: {
          legacy: { enabled: true },
          empty: { enabled: true, publicFields: [] },
          explicit: {
            enabled: true,
            publicFields: ["secret"],
            fieldUsage: { nom: "context_and_source", note: "context", secret: "excluded" },
          },
          denied: { enabled: true, fieldUsage: {} },
        },
      },
    };
    const parsed = parseChatbotInformationSources(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const models = parsed.value.dataSources?.models;
    expect(models?.legacy?.publicFields).toBeUndefined();
    expect(models?.empty?.publicFields).toEqual([]);
    expect(models?.explicit?.fieldUsage).toEqual(raw.dataSources.models.explicit.fieldUsage);
    expect(models?.denied?.fieldUsage).toEqual({});
    const source = models?.explicit;
    if (source === undefined) throw new Error("Source absente");
    expect(resolveFieldUsage(source, "nom")).toBe("context_and_source");
    expect(resolveFieldUsage(source, "note")).toBe("context");
    expect(resolveFieldUsage(source, "secret")).toBe("excluded");
    expect(resolveFieldUsage(source, "nouveau")).toBe("excluded");
    expect(resolveFieldUsage(source, "constructor")).toBe("excluded");
  });

  it.each(
    [null, [], "context", { secret: "public" }, { "": "context" }].map((fieldUsage) => ({
      fieldUsage,
    })),
  )("refuse une politique invalide : $fieldUsage", ({ fieldUsage }) => {
    const result = parseChatbotInformationSources({
      dataSources: { models: { produits: { enabled: true, fieldUsage } } },
    });
    expect(result.ok).toBe(false);
  });
});

describe("activation sécurisée de fieldUsage", () => {
  it("conserve uniquement les champs déjà publics lors de la migration explicite", () => {
    const source = { enabled: true, mode: "all" as const, ficheIds: [], publicFields: ["nom"] };
    expect(initialExplicitFieldUsage(source, ["nom", "secret", "description"])).toEqual({
      nom: "context_and_source",
      secret: "excluded",
      description: "excluded",
    });
    expect(resolveFieldUsage(source, "secret")).toBe("context");
  });
  it("exclut tous les champs sans publicFields et préserve une politique existante", () => {
    const source = { enabled: true, mode: "all" as const, ficheIds: [] };
    expect(initialExplicitFieldUsage(source, ["nom"])).toEqual({ nom: "excluded" });
    expect(initialExplicitFieldUsage({ ...source, publicFields: [] }, ["nom"])).toEqual({
      nom: "excluded",
    });
    expect(
      initialExplicitFieldUsage({ ...source, fieldUsage: { nom: "context" } }, ["nom", "nouveau"]),
    ).toEqual({ nom: "context", nouveau: "excluded" });
  });
});
