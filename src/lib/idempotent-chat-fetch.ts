/** Réémission réseau/502/503 avec le même clientMessageId.
 * Le serveur déduplique ; aucun nouvel identifiant n'est généré ici.
 */
export async function fetchChatWithIdempotentRetry(url: string, body: unknown): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (attempt === 0 && (response.status === 502 || response.status === 503)) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("CHAT_RETRY_FAILED");
}
