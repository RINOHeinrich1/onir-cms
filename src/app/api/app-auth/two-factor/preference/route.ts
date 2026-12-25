import { NextResponse } from "next/server";
import { AppError, UnauthorizedError, ValidationError } from "@/application/errors";
import {
  hashSessionToken,
  loadRegisteredLink,
  sendAuthCode,
  sessionTokenFromHeaders,
  tryEmailTransport,
} from "@/application/use-cases/app-users/app-user-auth";
import { parseAccountTwoFactorCommand } from "@/domain/account-two-factor";
import { hashLinkToken } from "@/domain/link-token";
import {
  changeAccountTwoFactor,
  confirmAccountTwoFactorDelivery,
  readAccountTwoFactor,
} from "@/infrastructure/db/account-two-factor-repository";
import { getPool } from "@/infrastructure/db/pool";
import { appUserAuthDependencies } from "../../_lib/deps";
import { clearAppUserSessionCookie } from "../../_lib/session-cookie";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, private" };
function failure(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers });
}
function handle(error: unknown) {
  return failure(
    error instanceof AppError && error.status < 500
      ? error.message
      : "Sécurité momentanément indisponible. Réessayez ou contactez l’administrateur.",
    error instanceof AppError ? error.status : 500,
  );
}
async function context(request: Request, token: unknown) {
  const session = sessionTokenFromHeaders(request.headers);
  if (!session) throw new UnauthorizedError();
  if (typeof token !== "string" || !token.trim()) throw new ValidationError();
  const deps = appUserAuthDependencies();
  const { link } = await loadRegisteredLink(deps, token).catch((error: unknown) => {
    if (error instanceof ValidationError) throw new UnauthorizedError();
    throw error;
  });
  return {
    link,
    deps,
    scope: {
      organizationId: link.organizationId,
      linkId: link.id,
      linkHash: hashLinkToken(token.trim()),
      sessionHash: hashSessionToken(session.trim()),
    },
  };
}
export async function GET(request: Request) {
  try {
    const { scope, link, deps } = await context(
      request,
      new URL(request.url).searchParams.get("token"),
    );
    const state = await readAccountTwoFactor(getPool(), scope);
    return NextResponse.json(
      { ...state, smtpConfigured: (await tryEmailTransport(deps, link.organizationId)) !== null },
      { headers },
    );
  } catch (error) {
    return handle(error);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
    )
      throw new ValidationError("JSON requis");
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ValidationError();
    const { token, ...input } = body as Record<string, unknown>;
    const command = parseAccountTwoFactorCommand(input);
    if (!command) throw new ValidationError("Demande de sécurité invalide");
    const { scope, link, deps } = await context(request, token);
    const result = await changeAccountTwoFactor(getPool(), scope, command);
    if (result.status === "incorrect") return failure("Mot de passe actuel incorrect", 400);
    if (result.status === "invalid") return failure("Code invalide ou expiré", 400);
    if (result.status === "limited")
      return failure("Trop de tentatives. Réessayez dans 15 minutes.", 429);
    if (result.status === "changed") {
      const response = NextResponse.json({ ok: true }, { headers });
      clearAppUserSessionCookie(response);
      return response;
    }
    if (result.status === "issued") {
      // Never return the email or code. Failed SMTP leaves an undelivered challenge.
      await sendAuthCode(deps, {
        organizationId: link.organizationId,
        link,
        to: result.email,
        code: result.code,
        purpose: result.purpose,
      });
      await confirmAccountTwoFactorDelivery(getPool(), scope, result.challengeId);
      return NextResponse.json(
        { challengeId: result.challengeId, expiresAt: result.expiresAt },
        { headers },
      );
    }
    throw new Error("Résultat de sécurité inattendu");
  } catch (error) {
    return handle(error);
  }
}
