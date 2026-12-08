import { describe, expect, it } from "vitest";
import {
  chatbotConfigPayload,
  defaultChatbotConfigDraft,
  draftFromConfig,
} from "@/components/links/chatbot-config-draft";
import {
  defaultChatbotDraftState,
  hydrateChatbotDraftState,
  isChatbotDraftStateMeaningful,
  serializeChatbotDraftState,
} from "@/components/links/chatbot-draft-state";
import {
  hasDraftInformationSource,
  legacySourcesForEditor,
  toggleDraftFicheId,
} from "@/components/links/chatbot-source-draft";
import { parseChatbotConfig } from "@/domain/entities/chatbot-config";
import {
  type ChatbotDataSources,
  defaultChatbotInformationSources,
} from "@/domain/entities/chatbot-information";

const unified: ChatbotDataSources = {
  models: {
    produits: {
      enabled: true,
      mode: "selected",
      ficheIds: ["p1"],
      fieldUsage: { nom: "context", prix: "context_and_source", secret: "excluded" },
      publicFields: ["secret"],
      restitutionTiming: "deferred",
      retrievalTiming: "immediate",
    },
    hotels: { enabled: false, mode: "selected", ficheIds: [], fieldUsage: {} },
  },
};
const legacyFlags = { connaissances: true, phototheque: true, lien: true };
const selection = { mode: "selected" as const, connaissanceIds: ["k1"], mediaIds: [] };
const mediaSelection = { mode: "selected" as const, connaissanceIds: [], mediaIds: ["m1"] };

describe("canonical sources of the chatbot wizard", () => {
  it("starts a new wizard in unified mode without enabling historical sources", () => {
    const state = defaultChatbotDraftState();
    expect(state.config.dataSources).toEqual({ models: {} });
    expect(isChatbotDraftStateMeaningful(state)).toBe(false);
    expect(hasDraftInformationSource(state.config.dataSources, true)).toBe(false);
    expect(hasDraftInformationSource(unified, false)).toBe(true);
    expect(hasDraftInformationSource(undefined, true)).toBe(true);
  });
  it("round-trips flat wizard sources, explicit policies and empty selections", () => {
    const state = defaultChatbotDraftState();
    state.config.dataSources = unified;
    const hydrated = hydrateChatbotDraftState(
      serializeChatbotDraftState(state),
      defaultChatbotDraftState(),
    );
    expect(hydrated.config.dataSources).toEqual(unified);
    expect(isChatbotDraftStateMeaningful(hydrated)).toBe(true);
  });
  it("saves a unified config without resurrecting historical selections or flags", () => {
    const draft = defaultChatbotConfigDraft();
    draft.dataSources = unified;
    draft.dataSelection = selection;
    const payload = chatbotConfigPayload(draft, { sources: legacyFlags });
    expect(payload.informationSources).toEqual({
      ...defaultChatbotInformationSources(),
      dataSources: unified,
    });
    expect(payload.dataSelection).toEqual({ mode: "selected", connaissanceIds: [], mediaIds: [] });
    expect(draftFromConfig(payload)?.dataSources).toEqual(unified);
  });
  it("neutralizes legacy inputs at the API boundary, not on historical reads", () => {
    const draft = defaultChatbotConfigDraft();
    const historical = chatbotConfigPayload(draft, { sources: legacyFlags });
    const input = {
      ...historical,
      dataSelection: selection,
      informationSources: { ...(historical.informationSources as object), dataSources: unified },
    };
    const parsed = parseChatbotConfig(input);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.informationSources).toEqual({
      ...defaultChatbotInformationSources(),
      dataSources: unified,
    });
    expect(parsed.value.dataSelection).toEqual({
      mode: "selected",
      connaissanceIds: [],
      mediaIds: [],
    });
    expect(parsed.value.searchTool?.enabled).toBe(false);
  });
  it("disables unified sources for collect without mutating the editor", () => {
    const draft = defaultChatbotConfigDraft();
    draft.mission = "collect";
    draft.dataSources = unified;
    const payload = chatbotConfigPayload(draft);
    const info = payload.informationSources as { dataSources: ChatbotDataSources };
    expect(info.dataSources.models.produits?.enabled).toBe(false);
    expect(info.dataSources.models.produits?.fieldUsage).toEqual(
      unified.models.produits?.fieldUsage,
    );
    expect(draft.dataSources.models.produits?.enabled).toBe(true);
  });
  it("preserves a historical snapshot on a save without explicit conversion", () => {
    const info = defaultChatbotInformationSources();
    info.connaissances = {
      enabled: true,
      selection: { mode: "selected", ids: ["old-k"] },
      maxEntries: 4,
    };
    info.medias = {
      enabled: false,
      types: ["photo"],
      selection: { mode: "selected", ids: ["old-m"] },
      access: "illustration",
      maxResults: 2,
    };
    const draft = draftFromConfig({
      ...chatbotConfigPayload(defaultChatbotConfigDraft()),
      informationSources: info,
    });
    expect(draft?.dataSources).toBeUndefined();
    expect(draft).not.toBeNull();
    if (draft === null) return;
    expect(chatbotConfigPayload(draft, { sources: legacyFlags }).informationSources).toEqual(info);
  });
  it("projects historical restrictions conservatively and never selects new fields by default", () => {
    const info = defaultChatbotInformationSources();
    info.connaissances = { enabled: true, selection: { mode: "all", ids: [] }, maxEntries: 40 };
    info.medias = {
      enabled: true,
      types: ["photo"],
      selection: { mode: "selected", ids: ["old-m"] },
      access: "illustration",
      maxResults: 3,
    };
    const converted = legacySourcesForEditor({
      sources: legacyFlags,
      selection,
      mediaSelection,
      information: info,
      modelSources: {
        connaissances: { enabled: true, mode: "selected", ficheIds: ["fiche-k"] },
        photos: { enabled: false, mode: "all", ficheIds: [] },
        liens: { enabled: true, mode: "all", ficheIds: [] },
      },
    });
    expect(converted.models.connaissances).toEqual({
      enabled: true,
      mode: "selected",
      ficheIds: ["fiche-k"],
      fieldUsage: { titre: "context", contenu: "context" },
    });
    expect(converted.models.photos?.enabled).toBe(false);
    expect(converted.models.photos?.ficheIds).toEqual(["old-m"]);
    expect(converted.models.liens?.enabled).toBe(false);
  });
  it("deselects both old and canonical aliases without dropping other IDs", () => {
    expect(toggleDraftFicheId(["old", "new", "other"], { id: "new", legacyId: "old" })).toEqual([
      "other",
    ]);
    expect(toggleDraftFicheId(["other"], { id: "new", legacyId: "old" })).toEqual(["other", "new"]);
  });
});
