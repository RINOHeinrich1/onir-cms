import { NextResponse } from "next/server";
import { AppError, UnauthorizedError, ValidationError } from "@/application/errors";
import {
  hashSessionToken,
  loadRegisteredLink,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import {
  type AccountProfilePatch,
  parseAccountProfilePatch,
  profileRecord,
} from "@/domain/account-profile";
import { hashLinkToken } from "@/domain/link-token";
import { accessAccountProfile } from "@/infrastructure/db/account-profile-repository";
import { getPool } from "@/infrastructure/db/pool";
import { appUserAuthDependencies } from "../_lib/deps";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, private" };
function failure(error: unknown): NextResponse {
  // No SQL details/values, credentials or payload in logs.
  const status = error instanceof AppError ? error.status : 500;
  return NextResponse.json(
    {
      error:
        error instanceof AppError && status < 500
          ? error.message
          : "Profil momentanément indisponible",
    },
    { status, headers },
  );
}
async function run(request: Request, token: string, patch?: AccountProfilePatch) {
  const session = sessionTokenFromHeaders(request.headers);
  if (!session || !token.trim()) throw new UnauthorizedError();
  // Public link repository resolves only the scope; authoritative checks in SQL.
  const { link } = await loadRegisteredLink(appUserAuthDependencies(), token);
  const profile = await accessAccountProfile(
    getPool(),
    {
      organizationId: link.organizationId,
      linkId: link.id,
      linkHash: hashLinkToken(token.trim()),
      sessionHash: hashSessionToken(session.trim()),
    },
    patch,
  );
  return NextResponse.json(profile, { headers });
}
export async function GET(request: Request): Promise<NextResponse> {
  try {
    return await run(request, new URL(request.url).searchParams.get("token") ?? "");
  } catch (error) {
    return failure(error);
  }
}
export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    if (
      request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
    )
      throw new ValidationError("JSON requis");
    const body: unknown = await request.json().catch(() => null);
    if (!profileRecord(body) || typeof body.token !== "string") throw new ValidationError();
    const { token, ...input } = body;
    const patch = parseAccountProfilePatch(input);
    if (patch === null) throw new ValidationError("Modification de profil invalide");
    return await run(request, token, patch);
  } catch (error) {
    return failure(error);
  }
}
