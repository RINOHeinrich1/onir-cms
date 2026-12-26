import { NextResponse } from "next/server";
import { AppError, UnauthorizedError, ValidationError } from "@/application/errors";
import {
  hashSessionToken,
  loadRegisteredLink,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import { parseAccountPasswordChange } from "@/domain/account-password";
import { hashLinkToken } from "@/domain/link-token";
import { changeAccountPassword } from "@/infrastructure/db/account-password-repository";
import { getPool } from "@/infrastructure/db/pool";
import { appUserAuthDependencies } from "../_lib/deps";
import { clearAppUserSessionCookie } from "../_lib/session-cookie";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, private" };
function failure(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers });
}
/** POST — changement personnel, jamais de compte désigné par le body. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (
      request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
    )
      throw new ValidationError("JSON requis");
    const session = sessionTokenFromHeaders(request.headers);
    if (!session) throw new UnauthorizedError();
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ValidationError();
    const { token, ...input } = body as Record<string, unknown>;
    const change = parseAccountPasswordChange(input);
    if (typeof token !== "string" || !token.trim() || !change)
      throw new ValidationError(
        "Renseignez le mot de passe actuel et un nouveau mot de passe différent (8 à 200 caractères)",
      );
    const { link } = await loadRegisteredLink(appUserAuthDependencies(), token).catch(
      (error: unknown) => {
        if (error instanceof ValidationError) throw new UnauthorizedError();
        throw error;
      },
    );
    const outcome = await changeAccountPassword(
      getPool(),
      {
        organizationId: link.organizationId,
        linkId: link.id,
        linkHash: hashLinkToken(token.trim()),
        sessionHash: hashSessionToken(session.trim()),
      },
      change,
    );
    if (outcome.status === "incorrect") return failure("Mot de passe actuel incorrect", 400);
    if (outcome.status === "limited")
      return failure("Trop de tentatives. Réessayez dans 15 minutes.", 429);
    const response = NextResponse.json({ ok: true }, { headers });
    clearAppUserSessionCookie(response);
    return response;
  } catch (error) {
    // No password, hash, credentials, token or DB exception in diagnostics.
    return failure(
      error instanceof AppError && error.status < 500
        ? error.message
        : "Changement momentanément indisponible",
      error instanceof AppError ? error.status : 500,
    );
  }
}
