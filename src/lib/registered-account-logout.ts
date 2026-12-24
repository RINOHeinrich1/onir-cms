/** Contrat de présentation uniquement. L'autorité reste la session vérifiée par l'API. */
export type RegisteredAccountState = { mode: "registered"; authenticated: boolean };

type RegisteredContext = {
  surface: "page" | "widget";
  state: { phase: string; account?: RegisteredAccountState };
};

/** Les anciens exports standalone indiquent registered par la phase auth. */
export function isRegisteredAccountPage(context: RegisteredContext): boolean {
  return (
    context.surface === "page" &&
    (context.state.account?.mode === "registered" || context.state.phase === "auth")
  );
}

export function registeredAccountState(
  context: RegisteredContext,
  phase: string,
): RegisteredAccountState | undefined {
  if (!isRegisteredAccountPage(context)) return undefined;
  return { mode: "registered", authenticated: phase === "chat" };
}

export function appAuthBaseUrl(platform: string): string {
  return platform.endsWith("/chat") ? `${platform.slice(0, -5)}/app-auth` : "/api/app-auth";
}

/** Ne jamais déclarer une déconnexion réussie sur erreur réseau ou HTTP. */
export async function requestRegisteredLogout(
  endpoint: string,
  request: typeof fetch = fetch,
): Promise<void> {
  const response = await request(endpoint, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const result: unknown = await response.json().catch(() => null);
  if (
    !response.ok ||
    result === null ||
    typeof result !== "object" ||
    !("ok" in result) ||
    result.ok !== true
  ) {
    throw new Error("La déconnexion n’a pas été confirmée.");
  }
}

/** Ne transmet ni sessionToken ni propriétés arbitraires de la réponse HTTP au template. */
export function publicAuthStep(result: Record<string, unknown>): {
  step: string;
  challengeId?: string;
  expiresAt?: string;
  message?: string;
} {
  return {
    step: typeof result.step === "string" ? result.step : "",
    ...(typeof result.challengeId === "string" ? { challengeId: result.challengeId } : {}),
    ...(typeof result.expiresAt === "string" ? { expiresAt: result.expiresAt } : {}),
    ...(typeof result.message === "string" ? { message: result.message } : {}),
  };
}
