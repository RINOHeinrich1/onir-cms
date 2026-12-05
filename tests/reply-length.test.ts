import { describe, expect, it, vi } from "vitest";
import type { AiClient, AiCompletionInput } from "@/application/ports/ai-client";
import { withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import {
  completeBoundedReply,
  INCOMPLETE_REPLY_FALLBACK,
  replyLengthGuardrail,
  structuredReplyTarget,
} from "@/application/use-cases/chat/reply-length";

const request: AiCompletionInput = {
  system: "Ne confirme pas les stocks. Réponds dans la langue du visiteur.",
  messages: [{ role: "user", content: "Que pouvez-vous faire ?" }],
  maxTokens: 400,
};

describe("garde-fou de longueur des réponses", () => {
  it("conserve une marge rédactionnelle pour le budget de 400 tokens", () => {
    const guardrail = replyLengthGuardrail(400);
    expect(guardrail).toContain("140 mots maximum");
    expect(guardrail).toContain("budget 400 tokens");
    expect(guardrail).toContain("Termine toujours tes phrases");
  });

  it("réduit la cible pour les petits budgets et les enveloppes JSON", () => {
    expect(replyLengthGuardrail(100)).toContain("35 mots maximum");
    expect(structuredReplyTarget(100)).toBe(25);
  });

  it("ne relance pas une réponse normale, même sans finish_reason", async () => {
    const complete = vi.fn(async () => "Je peux vous renseigner.");
    expect(await completeBoundedReply({ complete }, request)).toBe("Je peux vous renseigner.");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("réécrit une réponse coupée avec le même contexte et le même budget, usage enregistré", async () => {
    const usage = { promptTokens: 80, completionTokens: 400, totalTokens: 480 };
    const complete = vi
      .fn(async (input: AiCompletionInput) => {
        await input.onUsage?.(usage);
        input.onFinishReason?.("stop");
        return "Je collecte votre demande. Les stocks seront confirmés par l’équipe.";
      })
      .mockImplementationOnce(async (input) => {
        await input.onUsage?.(usage);
        input.onFinishReason?.("length");
        return "Je collecte votre demande et c'est l'";
      });
    const record = vi.fn();
    const answer = await completeBoundedReply(
      withAiUsage({ complete }, record, "chat_reply"),
      request,
    );
    expect(answer).toBe("Je collecte votre demande. Les stocks seront confirmés par l’équipe.");
    expect(complete).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1]?.[0].messages).toEqual(request.messages);
    expect(complete.mock.calls[1]?.[0].maxTokens).toBe(400);
    expect(complete.mock.calls[1]?.[0].system).toContain(request.system);
    expect(complete.mock.calls[1]?.[0].system).toContain("80 mots maximum");
    expect(complete.mock.calls[1]?.[0].system).not.toContain("c'est l'");
  });

  it("retente lorsque le fournisseur lève une erreur après length sur un texte vide", async () => {
    const complete = vi
      .fn(async (_input: AiCompletionInput) => "Une réponse courte.")
      .mockImplementationOnce(async (input) => {
        input.onFinishReason?.("length");
        throw new Error("Réponse IA vide");
      });
    expect(await completeBoundedReply({ complete }, request)).toBe("Une réponse courte.");
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it.each(["length", "empty", "error"] as const)(
    "ne publie pas le fragment si la reprise échoue (%s)",
    async (kind) => {
      const complete = vi
        .fn<AiClient["complete"]>(async (input: AiCompletionInput) => {
          if (kind === "error") throw new Error("Indisponible");
          if (kind === "length") input.onFinishReason?.("length");
          return kind === "empty" ? " " : "La livraison est garantie, sauf si";
        })
        .mockImplementationOnce(async (input) => {
          input.onFinishReason?.("length");
          return "Les prix sont";
        });
      expect(await completeBoundedReply({ complete }, request)).toBe(INCOMPLETE_REPLY_FALLBACK);
      expect(complete).toHaveBeenCalledTimes(2);
    },
  );

  it("ne transforme pas une panne initiale ordinaire en reprise de longueur", async () => {
    const complete = vi.fn(async () => {
      throw new Error("Indisponible");
    });
    await expect(completeBoundedReply({ complete }, request)).rejects.toThrow("Indisponible");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("ne fait qu'une reprise si un appel natif ou JSON a déjà été tronqué", async () => {
    const complete = vi.fn(async (input: AiCompletionInput) => {
      input.onFinishReason?.("length");
      return "Phrase interrompue";
    });
    expect(await completeBoundedReply({ complete }, request, true)).toBe(INCOMPLETE_REPLY_FALLBACK);
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
