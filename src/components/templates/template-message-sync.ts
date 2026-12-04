import type { TemplateMessage } from "@/domain/template-contract";

/** Un enrichissement terminal est irréversible pour un même message. Les métadonnées
 * spécifiques à la réponse POST peuvent toutefois arriver après le SSE. */
export function mergeTemplateMessages(
  current: TemplateMessage[],
  incoming: TemplateMessage[],
): TemplateMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = byId.get(message.id);
    const stale =
      previous !== undefined &&
      (previous.sourceEnrichment === "completed" || previous.sourceEnrichment === "empty") &&
      message.sourceEnrichment !== previous.sourceEnrichment;
    const next = stale ? previous : message;
    // Les DTO de transport ne contiennent pas toujours les connaissances du POST.
    // Une liste explicite vide reste une valeur, pas une absence.
    const knowledge = stale
      ? (previous.knowledge ?? message.knowledge)
      : (message.knowledge ?? previous?.knowledge);
    const userState = message.userState ?? previous?.userState;
    byId.set(message.id, {
      ...next,
      ...(knowledge === undefined ? {} : { knowledge }),
      ...(userState === undefined ? {} : { userState }),
    });
  }
  return [...byId.values()].sort((a, b) =>
    a.at === b.at ? a.id.localeCompare(b.id) : a.at.localeCompare(b.at),
  );
}

/** Annule aussi le timer, pas seulement le fetch, lors d'un changement de conversation. */
export function waitForSourceRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
