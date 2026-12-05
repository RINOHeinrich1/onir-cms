import { describe, expect, it, vi } from "vitest";
import type { AiCompletionInput } from "@/application/ports/ai-client";
import {
  type ProjectedReplyCandidate,
  projectFinalSourceSelection,
} from "@/application/use-cases/chat/conversation-reply-projection";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  completeWithFinalSourceSelection,
  parseFinalSourceReply,
} from "@/application/use-cases/chat/final-source-selection";
import type { LegacyMedia } from "@/application/use-cases/chat/legacy-source-projection";
import { INCOMPLETE_REPLY_FALLBACK } from "@/application/use-cases/chat/reply-length";

const candidates: ProjectedReplyCandidate[] = [
  {
    ref: "s1",
    presentable: true,
    source: {
      id: "real-product-id",
      modelKey: "catalogue",
      label: "Produits",
      fields: [{ key: "prix", label: "Prix", type: "number", value: 150000 }],
    },
    connaissances: [],
    medias: [],
  },
  {
    ref: "s2",
    presentable: false,
    source: null,
    connaissances: [{ ref: "real-knowledge-id", titre: "Information" }],
    medias: [],
  },
  {
    ref: "s3",
    presentable: true,
    source: null,
    connaissances: [],
    medias: [{ id: "legacy-photo-id", type: "photo", libelle: "Illustration" } as LegacyMedia],
  },
];

function envelope(usedSourceIds: unknown, sourceIds: unknown): string {
  return JSON.stringify({ content: "Voici la réponse.", usedSourceIds, sourceIds });
}

function completeInput(complete: (input: AiCompletionInput) => Promise<string>) {
  return {
    ai: { complete },
    system: "Données autorisées",
    messages: [{ role: "user" as const, content: "Question" }],
    maxTokens: 100,
    candidates,
    trace: { organizationId: "org", linkId: "link", configId: "cfg" },
  };
}

describe("sélection finale des sources — 02.B", () => {
  it("sépare les sources utilisées et présentées et préserve la valeur originale", () => {
    const raw = JSON.stringify({
      content: "Voici la réponse.",
      usedSourceIds: ["s2"],
      sourceIds: ["s1", "s3"],
      sources: [{ id: "real-product-id", fields: [{ key: "prix", value: 1 }] }],
    });
    const selection = parseFinalSourceReply(raw, candidates);
    const projection = projectFinalSourceSelection(selection);
    expect(selection.status).toBe("ok");
    expect(projection.connaissances).toEqual(candidates[1]?.connaissances);
    expect(projection.medias).toEqual(candidates[2]?.medias);
    expect(conversationSourcePayload(projection.blocks).sources).toEqual([candidates[0]?.source]);
  });

  it("filtre les références étrangères, context-only et les doublons", () => {
    const reply = parseFinalSourceReply(
      envelope(["s2", "foreign", "s2"], ["s2", "s1", "s1", "real-product-id"]),
      candidates,
    );
    expect(reply.status).toBe("invalid_refs");
    expect(reply.used.map((entry) => entry.ref)).toEqual(["s2"]);
    expect(reply.presented.map((entry) => entry.ref)).toEqual(["s1"]);
  });

  it("accepte une sélection vide sans fallback vers toutes les fiches", () => {
    const reply = parseFinalSourceReply(envelope([], []), candidates);
    expect(reply.status).toBe("ok");
    expect(projectFinalSourceSelection(reply)).toEqual({
      blocks: [],
      connaissances: [],
      medias: [],
    });
  });

  it("ne joint pas un média utilisé uniquement pour comprendre", () => {
    const reply = parseFinalSourceReply(envelope(["s3"], []), candidates);
    expect(projectFinalSourceSelection(reply).medias).toEqual([]);
  });

  it("préserve l'ordre de présentation décidé par le modèle", () => {
    const reply = parseFinalSourceReply(envelope([], ["s3", "s1"]), candidates);
    expect(reply.presented.map((entry) => entry.ref)).toEqual(["s3", "s1"]);
  });

  it("accepte une enveloppe JSON entourée d'une clôture Markdown", () => {
    expect(
      parseFinalSourceReply(`\`\`\`json\n${envelope([], [])}\n\`\`\``, candidates).status,
    ).toBe("ok");
  });

  it.each(["{", '{"content":"Voici', 'Préambule {"sourceIds": [', "[]", '"texte"'])(
    "ne restitue pas une enveloppe invalide : %s",
    (raw) => {
      expect(parseFinalSourceReply(raw, candidates).content).toBeNull();
    },
  );

  it("rejette une liste de références non conforme sans attacher de données", () => {
    const reply = parseFinalSourceReply(envelope(["s2"], [{ id: "s1" }]), candidates);
    expect(reply.status).toBe("invalid_envelope");
    expect(reply.content).toBe("Voici la réponse.");
    expect(reply.used).toEqual([]);
    expect(reply.presented).toEqual([]);
  });

  it("utilise un seul appel nominal, sans augmenter le budget", async () => {
    const complete = vi.fn(async (_input: AiCompletionInput) => envelope(["s2"], ["s1"]));
    const reply = await completeWithFinalSourceSelection(completeInput(complete));
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 100 }));
    expect(reply.answer).toBe("Voici la réponse.");
    expect(projectFinalSourceSelection(reply).blocks).toHaveLength(1);
  });

  it("répare une réponse tronquée au plus une fois", async () => {
    const complete = vi
      .fn(async (input: AiCompletionInput) => {
        input.onFinishReason?.("length");
        return '{"content":"tronqué';
      })
      .mockImplementationOnce(async (input) => {
        input.onFinishReason?.("length");
        return '{"content":"tronqué';
      })
      .mockImplementationOnce(async (input) => {
        input.onFinishReason?.("stop");
        return envelope([], ["s1"]);
      });
    const reply = await completeWithFinalSourceSelection(completeInput(complete));
    expect(complete).toHaveBeenCalledTimes(2);
    expect(projectFinalSourceSelection(reply).blocks).toHaveLength(1);
    expect(reply.answer).not.toContain("tronqué");
  });

  it("conserve le texte seul si le fournisseur ignore deux fois le protocole", async () => {
    const complete = vi.fn(async () => "Texte naturel sans enveloppe.");
    const reply = await completeWithFinalSourceSelection(completeInput(complete));
    expect(complete).toHaveBeenCalledTimes(2);
    expect(reply).toEqual({ answer: "Texte naturel sans enveloppe.", used: [], presented: [] });
  });

  it("ne publie ni JSON brut ni sources si les deux tentatives sont inexploitables", async () => {
    const complete = vi.fn(async () => '{"content":"incomplet');
    await expect(completeWithFinalSourceSelection(completeInput(complete))).rejects.toThrow(
      "inexploitable",
    );
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("ne conserve aucune sélection lorsque les deux réponses sont arrêtées par la limite", async () => {
    const complete = vi.fn(async (input: AiCompletionInput) => {
      input.onFinishReason?.("length");
      return envelope(["s2"], ["s1", "s3"]);
    });
    const reply = await completeWithFinalSourceSelection(completeInput(complete));
    expect(reply.used).toEqual([]);
    expect(reply.presented).toEqual([]);
    expect(reply.answer).toBe(INCOMPLETE_REPLY_FALLBACK);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("ne divulgue aucun fragment JSON si les deux tentatives atteignent la limite", async () => {
    const complete = vi.fn(async (input: AiCompletionInput) => {
      input.onFinishReason?.("length");
      return '{"content":"Voici les prix, sauf';
    });
    const reply = await completeWithFinalSourceSelection(completeInput(complete));
    expect(reply).toEqual({ answer: INCOMPLETE_REPLY_FALLBACK, used: [], presented: [] });
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("récupère une sortie vide signalée length, puis conserve la sélection du retry", async () => {
    const complete = vi
      .fn(async (_input: AiCompletionInput) => envelope([], ["s1"]))
      .mockImplementationOnce(async (input) => {
        input.onFinishReason?.("length");
        throw new Error("Réponse IA vide");
      });
    const reply = await completeWithFinalSourceSelection(completeInput(complete));
    expect(reply.presented.map((entry) => entry.ref)).toEqual(["s1"]);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1]?.[0].maxTokens).toBe(100);
  });
});
