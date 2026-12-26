import type {
  AccountProfile,
  AccountProfilePatch,
  AccountProfileResult,
} from "@/domain/account-profile";
import { profileRecord } from "@/domain/account-profile";

export function accountProfileError(
  code = "ACCOUNT_UNAVAILABLE",
  message = "Profil indisponible",
): AccountProfileResult {
  return { status: "error", code, message };
}

/** Appels depuis l'hôte uniquement, pas de token de session dans le contrat template. */
export async function requestAccountProfile(
  endpoint: string,
  token: string,
  patch?: AccountProfilePatch,
  signal?: AbortSignal,
): Promise<AccountProfileResult> {
  try {
    const timeout = AbortSignal.timeout(15000);
    const response = await fetch(
      patch === undefined ? `${endpoint}?token=${encodeURIComponent(token)}` : endpoint,
      {
        method: patch === undefined ? "GET" : "PATCH",
        credentials: "include",
        cache: "no-store",
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        ...(patch === undefined
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...patch, token }),
            }),
      },
    );
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok)
      return accountProfileError(
        response.status === 409
          ? "PROFILE_CONFLICT"
          : response.status === 401 || response.status === 403
            ? "SESSION_REQUIRED"
            : response.status === 400
              ? "PROFILE_INVALID"
              : "PROFILE_UNAVAILABLE",
        profileRecord(body) && typeof body.error === "string" ? body.error : "Profil indisponible",
      );
    if (
      !profileRecord(body) ||
      typeof body.revision !== "string" ||
      !Array.isArray(body.fields) ||
      typeof body.nom !== "string" ||
      typeof body.prenom !== "string" ||
      typeof body.email !== "string"
    )
      return accountProfileError();
    // The API returns a projected DTO, not an entity. No global context state.
    return { status: "ok", profile: body as unknown as AccountProfile };
  } catch {
    return accountProfileError("PROFILE_NETWORK", "Impossible de joindre le serveur");
  }
}

export function previewAccountProfile(patch?: AccountProfilePatch): AccountProfileResult {
  // Synthetic profile only, no fetch nor real user identity.
  return {
    status: "ok",
    profile: {
      nom: patch?.nom ?? "Exemple",
      prenom: patch?.prenom ?? "Profil",
      email: "profil@example.test",
      revision: "0".repeat(64),
      modelVersion: null,
      fields: [],
    },
  };
}
