import { describe, expect, it } from "vitest";
import {
  chatbotDataDraftCount,
  hydrateChatbotDataDraft,
  serializeChatbotDataDraft,
} from "@/components/links/chatbot-data-draft";
import { collectTemporaryFicheIds } from "@/domain/entities/chatbot-draft";

describe("brouillons génériques de données", () => {
  it("convertit les brouillons historiques sans perdre les références", () => {
    const draft = hydrateChatbotDataDraft({
      connaissances: [{ id: "c", titre: "T", contenu: "C" }],
      liens: [{ id: "l", libelle: "L", url: "https://example.com" }],
      photos: [{ id: "p", mediaId: "f", libelle: "P" }],
    });
    expect(chatbotDataDraftCount(draft)).toBe(3);
    expect(draft.records.map((item) => item.modelKey)).toEqual([
      "connaissances",
      "liens",
      "photos",
    ]);
    expect(collectTemporaryFicheIds({ dataDraft: serializeChatbotDataDraft(draft) })).toEqual([
      "f",
    ]);
    expect(hydrateChatbotDataDraft(serializeChatbotDataDraft(draft))).toEqual(draft);
  });
  it("conserve la structure arbitraire et les ressources", () => {
    const draft = {
      records: [
        {
          id: "1",
          modelKey: "hotel",
          data: {
            chambres: 5,
            photos: ["orgs/test/fiche-resources/photo.png"],
            contact: { nom: "A" },
          },
          ficheId: "f",
        },
      ],
    };
    expect(hydrateChatbotDataDraft(serializeChatbotDataDraft(draft))).toEqual(draft);
  });
  it("ignore les références invalides", () => {
    expect(hydrateChatbotDataDraft({ records: [null, { modelKey: "hotel" }] })).toEqual({
      records: [],
    });
  });
});
