/** Consigne de concision ajoutée automatiquement au prompt de réponse. */
export function replyLengthGuardrail(maxTokens: number): string {
  const words = Math.max(40, Math.floor(maxTokens * 0.6));
  return [
    "Contrainte de concision :",
    `ta réponse complète doit tenir en environ ${words} mots maximum (budget ${maxTokens} tokens).`,
    "Termine toujours tes phrases.",
    "Si le sujet nécessite plus de détails, donne une synthèse claire et propose de poursuivre.",
  ].join(" ");
}

/** Réponse courte de repli : aucun contenu partiel ni marqueur technique. */
export const SAFE_TRUNCATED_REPLY =
  "Je n’ai pas pu formuler une réponse complète et fiable. Reformulez votre demande ou réessayez.";

/** Compatibilité interne : les parcours visiteurs ne doivent plus publier ce marqueur. */
export function interruptedAnswerMarker(): string {
  return "";
}
