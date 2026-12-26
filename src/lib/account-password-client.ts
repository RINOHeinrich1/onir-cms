import type { AccountPasswordChange, AccountPasswordResult } from "@/domain/account-password";

/** Seul l'hôte appelle cette API. Ne pas transmettre de secret à un template. */
export async function requestAccountPassword(
  endpoint: string,
  token: string,
  change: AccountPasswordChange,
  request: typeof fetch = fetch,
): Promise<AccountPasswordResult> {
  try {
    const response = await request(endpoint, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ token, ...change }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok && body && typeof body === "object" && "ok" in body && body.ok === true)
      return { status: "ok" };
    // Definite refusal: keep the current session on a validation/rate failure.
    if (
      response.status === 400 ||
      response.status === 429 ||
      response.status === 401 ||
      response.status === 403
    ) {
      return {
        status:
          response.status === 429
            ? "limited"
            : response.status === 400
              ? "invalid"
              : "unauthorized",
        message:
          body && typeof body === "object" && "error" in body && typeof body.error === "string"
            ? body.error
            : "Changement refusé",
      };
    }
  } catch {
    // An interrupted response may follow a committed transaction.
  }
  return {
    status: "uncertain",
    message: "Le changement n’a pas pu être confirmé. Reconnectez-vous.",
  };
}
