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

/** Reprise bornée des sources différées, commune aux deux hôtes publics. */
export async function completePendingSourceMessages<
  T extends {
    id: string;
    sourceEnrichment?: "pending" | "completed" | "empty";
  },
>(input: {
  platform: string;
  conversationId: string;
  ids: string[];
  signal: AbortSignal;
  isCurrent: () => boolean;
  receive: (message: T) => void;
}): Promise<void> {
  const { platform, conversationId, ids, signal, isCurrent, receive } = input;
  const delays = [1000, 2000, 5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000];
  for (const id of ids) {
    for (let attempt = 0; attempt <= delays.length && !signal.aborted; attempt += 1) {
      if (!isCurrent()) return;
      let retryAfter = 0;
      try {
        const response = await fetch(`${platform}/sources`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({ conversationId, messageId: id }),
        });
        if (response.ok) {
          const json = (await response.json()) as { message?: T };
          if (
            !signal.aborted &&
            isCurrent() &&
            json.message?.id === id &&
            (json.message.sourceEnrichment === "completed" ||
              json.message.sourceEnrichment === "empty")
          ) {
            receive(json.message);
            break;
          }
        } else if (response.status === 429) {
          const seconds = Number(response.headers.get("Retry-After"));
          retryAfter = Number.isFinite(seconds)
            ? Math.max(0, Math.min(seconds * 1000, 300_000))
            : 0;
        } else if ([400, 403, 404].includes(response.status)) break;
      } catch {
        // Le texte et les sources immédiates restent disponibles.
      }
      if (!isCurrent()) return;
      const delay = delays[attempt];
      if (!signal.aborted && delay !== undefined)
        await waitForSourceRetry(Math.max(delay, retryAfter), signal);
    }
  }
}
