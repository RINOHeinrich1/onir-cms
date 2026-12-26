import { describe, expect, it } from "vitest";
import {
  chatbotDraftSaveAction,
  defaultChatbotDraftState,
  hydrateChatbotDraftState,
  isChatbotDraftStateMeaningful,
  serializeChatbotDraftState,
} from "@/components/links/chatbot-draft-state";
import {
  PROJECT_ORIENTATIONS,
  parseProjectOrientation,
  projectCreationHref,
} from "@/components/links/project-orientation";
import { collectTemporaryFicheIds } from "@/domain/entities/chatbot-draft";

describe("état de brouillon de chatbot", () => {
  it("considère le wizard vierge comme non significatif", () => {
    const state = defaultChatbotDraftState("conf-1");
    expect(state.channels.page.confidentialiteId).toBe("conf-1");
    expect(isChatbotDraftStateMeaningful(state)).toBe(false);
  });

  it("conserve uniquement une orientation de guidage, sans changer les réglages ni créer de brouillon vide", () => {
    const blank = defaultChatbotDraftState("conf-1");
    const serializedBlank = serializeChatbotDraftState(blank);
    expect(serializedBlank).not.toHaveProperty("projectOrientation");
    expect(serializedBlank.wizardVersion).toBe(3);
    for (const { id } of PROJECT_ORIENTATIONS) {
      expect(parseProjectOrientation(id)).toBe(id);
      expect(projectCreationHref(id)).toBe(`/liens/nouveau?orientation=${id}`);
      const oriented = { ...blank, projectOrientation: id };
      expect(isChatbotDraftStateMeaningful(oriented)).toBe(false);
      expect(serializeChatbotDraftState(oriented)).toEqual({
        ...serializedBlank,
        projectOrientation: id,
      });
      const named = { ...oriented, label: "Projet test" };
      expect(isChatbotDraftStateMeaningful(named)).toBe(true);
      const hydrated = hydrateChatbotDraftState(
        serializeChatbotDraftState(named),
        defaultChatbotDraftState("conf-1"),
      );
      expect(hydrated.projectOrientation).toBe(id);
      expect(serializeChatbotDraftState(hydrated)).toEqual(serializeChatbotDraftState(named));
    }
  });

  it("ignore les orientations inconnues, multiples ou non scalaires et conserve les brouillons historiques", () => {
    const blank = defaultChatbotDraftState("conf-1");
    const legacy = serializeChatbotDraftState({ ...blank, label: "Legacy" });
    for (const invalid of [
      undefined,
      null,
      "",
      "video-4k",
      "Website",
      ["website"],
      ["assistant", "website"],
      { id: "website" },
      1,
    ]) {
      expect(parseProjectOrientation(invalid)).toBeNull();
      const hydrated = hydrateChatbotDraftState(
        { ...legacy, projectOrientation: invalid },
        { ...blank, projectOrientation: "assistant" },
      );
      expect(hydrated.projectOrientation).toBeNull();
      expect(serializeChatbotDraftState(hydrated)).toEqual(legacy);
    }
    expect(projectCreationHref(null)).toBe("/liens/nouveau");
    expect(hydrateChatbotDraftState(legacy, blank).projectOrientation).toBeNull();
  });

  it("détecte un libellé, une sélection de données ou un ajout", () => {
    const labelled = defaultChatbotDraftState();
    labelled.label = "Campagne";
    expect(isChatbotDraftStateMeaningful(labelled)).toBe(true);

    const selected = defaultChatbotDraftState();
    selected.config.dataSelection = { mode: "selected", connaissanceIds: ["k1"], mediaIds: [] };
    expect(isChatbotDraftStateMeaningful(selected)).toBe(true);

    const withPhoto = defaultChatbotDraftState();
    withPhoto.dataDraft.records = [
      {
        id: "p1",
        modelKey: "photos",
        data: { libelle: "Photo", description: "" },
        ficheId: "media-1",
      },
    ];
    expect(isChatbotDraftStateMeaningful(withPhoto)).toBe(true);
  });

  it("sérialise puis recharge toutes les données du wizard", () => {
    const state = defaultChatbotDraftState("conf-1");
    state.step = 3;
    state.type = "standard";
    state.label = "Mon brouillon";
    state.config.behaviorMode = "expert";
    state.config.systemPrompt = "Prompt expert";
    state.config.dataSelection = {
      mode: "selected",
      connaissanceIds: ["k1", "k2"],
      mediaIds: ["m1"],
    };
    state.config.fiches = [
      {
        id: "f1",
        key: "fiche-projet",
        label: "Fiche projet",
        description: "desc",
        intent: "intent",
        instructions: "instructions",
        renderTemplate: "# {{contact}}",
        fields: [
          {
            id: "field-1",
            name: "contact",
            label: "Contact",
            type: "text",
            required: true,
            options: "",
            unit: "",
            example: "",
          },
        ],
      },
    ];
    state.channels.widget.enabled = true;
    state.activeChannel = "widget";
    state.quota = {
      maxFiches: "10",
      maxTokens: "2000",
      tokenResetMode: "duration",
      tokenResetDays: "30",
    };
    state.ai = { aiProviderId: "provider-1", aiModel: "model-1" };
    state.dataDraft = {
      records: [
        { id: "c1", modelKey: "connaissances", data: { titre: "Titre", contenu: "Contenu" } },
        {
          id: "l1",
          modelKey: "liens",
          data: { libelle: "Lien", url: "https://example.com", description: "d" },
        },
        {
          id: "p1",
          modelKey: "photos",
          data: { libelle: "Photo", description: "pd" },
          ficheId: "media-1",
        },
        { id: "h1", modelKey: "hotel", data: { nom: "Tana", chambres: 12 } },
      ],
    };
    const serialized = serializeChatbotDraftState(state);
    expect(JSON.stringify(serialized)).not.toContain('"fichier"');
    expect(serialized).toMatchObject({
      step: 3,
      type: "standard",
      label: "Mon brouillon",
      dataDraft: state.dataDraft,
    });

    const hydrated = hydrateChatbotDraftState(serialized, defaultChatbotDraftState());
    expect(hydrated.step).toBe(3);
    expect(hydrated.type).toBe("standard");
    expect(hydrated.label).toBe("Mon brouillon");
    expect(hydrated.config.behaviorMode).toBe("expert");
    expect(hydrated.config.systemPrompt).toBe("Prompt expert");
    expect(hydrated.config.dataSelection).toEqual({
      mode: "selected",
      connaissanceIds: ["k1", "k2"],
      mediaIds: ["m1"],
    });
    expect(hydrated.config.fiches).toHaveLength(1);
    expect(hydrated.config.fiches[0]?.fields[0]?.name).toBe("contact");
    expect(hydrated.channels.widget.enabled).toBe(true);
    expect(hydrated.activeChannel).toBe("widget");
    expect(hydrated.quota).toEqual({
      maxFiches: "10",
      maxTokens: "2000",
      tokenResetMode: "duration",
      tokenResetDays: "30",
    });
    expect(hydrated.ai).toEqual({ aiProviderId: "provider-1", aiModel: "model-1" });
    expect(hydrated.dataDraft).toEqual(state.dataDraft);
  });

  it("tolère un état partiel ou invalide", () => {
    const fallback = defaultChatbotDraftState("conf-1");
    const hydrated = hydrateChatbotDraftState(
      {
        step: 99,
        type: "inconnu",
        channels: { page: { enabled: "oui" } },
        dataDraft: { photos: [{ libelle: "sans média" }] },
      },
      fallback,
    );
    expect(hydrated.step).toBe(6);
    expect(hydrated.type).toBe("standard");
    expect(hydrated.channels.page.enabled).toBe(true);
    expect(hydrated.dataDraft.records).toEqual([]);
  });

  it("mappe les anciens numéros d’étape vers la structure courante", () => {
    const legacy = hydrateChatbotDraftState({ step: 4 }, defaultChatbotDraftState("conf-1"));
    const v2 = hydrateChatbotDraftState(
      { wizardVersion: 2, step: 4 },
      defaultChatbotDraftState("conf-1"),
    );
    expect(legacy.step).toBe(3);
    expect(v2.step).toBe(6);
  });

  it("décide create une seule fois puis update", () => {
    expect(
      chatbotDraftSaveAction({
        draftId: null,
        savedSignature: null,
        currentSignature: "a",
        meaningful: false,
      }),
    ).toBe("none");
    expect(
      chatbotDraftSaveAction({
        draftId: null,
        savedSignature: null,
        currentSignature: "a",
        meaningful: true,
      }),
    ).toBe("create");
    expect(
      chatbotDraftSaveAction({
        draftId: "d1",
        savedSignature: "a",
        currentSignature: "a",
        meaningful: true,
      }),
    ).toBe("none");
    expect(
      chatbotDraftSaveAction({
        draftId: "d1",
        savedSignature: "a",
        currentSignature: "b",
        meaningful: true,
      }),
    ).toBe("update");
  });

  it("extrait uniquement les photos temporaires référencées", () => {
    expect(
      collectTemporaryFicheIds({
        dataDraft: {
          photos: [
            { id: "p1", mediaId: "media-1" },
            { id: "p2", mediaId: "media-1" },
            { id: "p3" },
            { id: "p4", mediaId: "  " },
          ],
        },
      }),
    ).toEqual(["media-1"]);
    expect(collectTemporaryFicheIds(null)).toEqual([]);
    expect(collectTemporaryFicheIds({ dataDraft: { photos: "x" } })).toEqual([]);
  });
});
