import type { AiClient, AiCompletionInput } from "@/application/ports/ai-client";

/** Cibles indicatives, pas une conversion mots/tokens garantie. */
export function replyLengthGuardrail(maxTokens: number): string {
  const words = Math.max(1, Math.floor(maxTokens * 0.35));
  return [
    "Contrainte de concision :",
    `vise environ ${words} mots maximum (budget ${maxTokens} tokens, marge comprise).`,
    "Termine toujours tes phrases.",
    "Donne d'abord l'essentiel, sans introduction ni répétition inutiles. Si nécessaire, propose de poursuivre.",
  ].join(" ");
}

/** La structure et les références consomment aussi le budget de génération. */
export function structuredReplyTarget(maxTokens: number): number {
  return Math.max(1, Math.floor(maxTokens * 0.25));
}

export function compactReplyInstruction(maxTokens: number, structured = false): string {
  const words = Math.max(1, Math.floor(maxTokens * (structured ? 0.15 : 0.2)));
  return [
    "Reprise : la tentative précédente était incomplète ou invalide.",
    `Rédige une nouvelle réponse complète en environ ${words} mots maximum, avec le même budget de ${maxTokens} tokens.`,
    "Garde l'information essentielle et les restrictions métier. Termine les phrases. N'annonce aucune action non effectuée.",
  ].join(" ");
}

/** Ne pas inventer une fin ni supprimer une restriction métier en coupant du texte. */
export const INCOMPLETE_REPLY_FALLBACK =
  "Je n’ai pas pu terminer ma réponse. Pouvez-vous reformuler votre question ?";

export type ReplyAttempt = { content: string; truncated: boolean };

/**
 * La raison d'arrêt appartient à une seule tentative. Certains clients lèvent
 * une erreur sur un contenu vide après avoir remonté `length`.
 */
export async function completeReplyAttempt(
  ai: AiClient,
  input: AiCompletionInput,
): Promise<ReplyAttempt> {
  let truncated = false;
  try {
    const content = await ai.complete({
      ...input,
      onFinishReason: (reason) => {
        truncated = reason === "length";
        input.onFinishReason?.(reason);
      },
    });
    return { content, truncated };
  } catch (error) {
    if (!truncated || input.signal?.aborted) throw error;
    return { content: "", truncated: true };
  }
}

/**
 * Une seule reprise rédactionnelle, sans réexécuter récupération ou outils.
 * `compactOnly` : une première génération (native ou JSON) a déjà été tronquée.
 */
export async function completeBoundedReply(
  ai: AiClient,
  input: Omit<AiCompletionInput, "tools" | "toolChoice" | "structured">,
  compactOnly = false,
): Promise<string> {
  if (!compactOnly) {
    const first = await completeReplyAttempt(ai, input);
    if (!first.truncated) return first.content;
  }
  try {
    const retry = await completeReplyAttempt(ai, {
      ...input,
      system: `${input.system}\n\n${compactReplyInstruction(input.maxTokens ?? 700)}`,
    });
    if (!retry.truncated && retry.content.trim() !== "") return retry.content;
  } catch (error) {
    if (input.signal?.aborted) throw error;
    // Une reprise indisponible ne doit pas publier la tentative mutilée.
  }
  return INCOMPLETE_REPLY_FALLBACK;
}
