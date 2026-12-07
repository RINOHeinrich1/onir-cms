import { AppError } from "@/application/errors";
import type { AiClient, AiMessage } from "@/application/ports/ai-client";
import { SAFE_TRUNCATED_REPLY } from "./reply-length";

/** Réponse finale sans sélection de sources : une seule reprise si tronquée.
 * Aucun outil, recherche, webhook ou effet métier n'est rejoué ici.
 */
export async function completePlainReply(input: {
  ai: AiClient;
  system: string;
  messages: AiMessage[];
  maxTokens: number;
}): Promise<string> {
  let reason: string | null = null;
  let first: string;
  try {
    first = await input.ai.complete({
      system: input.system,
      messages: input.messages,
      maxTokens: input.maxTokens,
      onFinishReason: (value) => {
        reason = value;
      },
    });
  } catch (error) {
    throw error instanceof AppError ? error : new Error("AI_PROVIDER_FAILED");
  }
  if (reason !== "length") return first;

  const retryBudget = Math.min(1600, Math.max(input.maxTokens, 900));
  let retryReason: string | null = null;
  try {
    const retry = await input.ai.complete({
      system: `${input.system}\n\nLa tentative précédente a été coupée. Produis maintenant une réponse complète, concise et sans dépasser la limite.`,
      messages: input.messages,
      maxTokens: retryBudget,
      onFinishReason: (value) => {
        retryReason = value;
      },
    });
    return retryReason === "length" || retry.trim() === "" ? SAFE_TRUNCATED_REPLY : retry;
  } catch (error) {
    if (error instanceof AppError) throw error;
    return SAFE_TRUNCATED_REPLY;
  }
}
