import { describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/application/errors";
import type { AiClient, AiCompletionInput } from "@/application/ports/ai-client";
import { completePlainReply } from "@/application/use-cases/chat/complete-plain-reply";
import { SAFE_TRUNCATED_REPLY } from "@/application/use-cases/chat/reply-length";

function client(complete: AiClient["complete"]): AiClient {
  return { complete };
}
const input = { system: "Toujours répondre en anglais.", messages: [] as never[], maxTokens: 400 };
function observed(content: string, reason = "stop") {
  return async (request: AiCompletionInput) => {
    request.onFinishReason?.(reason);
    return content;
  };
}
describe("réponse finale en texte simple", () => {
  it("reprend une fois avec un budget ciblé si la première réponse est tronquée", async () => {
    const complete = vi
      .fn<AiClient["complete"]>()
      .mockImplementationOnce(observed("partiel", "length"))
      .mockImplementationOnce(observed("réponse complète"));
    await expect(completePlainReply({ ...input, ai: client(complete) })).resolves.toBe(
      "réponse complète",
    );
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1]?.[0]?.maxTokens).toBe(900);
  });
  it("ne fait aucun appel supplémentaire quand la réponse est complète", async () => {
    const complete = vi.fn<AiClient["complete"]>().mockImplementationOnce(observed("ok"));
    await expect(completePlainReply({ ...input, ai: client(complete) })).resolves.toBe("ok");
    expect(complete).toHaveBeenCalledTimes(1);
  });
  it("publie un repli sûr si les deux réponses sont tronquées", async () => {
    const complete = vi
      .fn<AiClient["complete"]>()
      .mockImplementationOnce(observed("partiel 1", "length"))
      .mockImplementationOnce(observed("partiel 2", "length"));
    await expect(completePlainReply({ ...input, ai: client(complete) })).resolves.toBe(
      SAFE_TRUNCATED_REPLY,
    );
  });
  it("publie un repli sûr si la reprise lève une erreur fournisseur", async () => {
    const complete = vi
      .fn<AiClient["complete"]>()
      .mockImplementationOnce(observed("partiel", "length"))
      .mockImplementationOnce(async () => {
        throw new Error("provider");
      });
    await expect(completePlainReply({ ...input, ai: client(complete) })).resolves.toBe(
      SAFE_TRUNCATED_REPLY,
    );
  });
  it("ne masque pas une erreur d'autorisation", async () => {
    const complete = vi.fn<AiClient["complete"]>().mockRejectedValueOnce(new ForbiddenError());
    await expect(completePlainReply({ ...input, ai: client(complete) })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
