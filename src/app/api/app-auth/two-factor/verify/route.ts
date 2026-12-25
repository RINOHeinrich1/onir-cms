import { NextResponse } from "next/server";
import { verifyAppUserTwoFactor } from "@/application/use-cases/app-users/app-user-auth";
import { errorResponse } from "../../../_lib/errors";
import { clientIp, readJsonObject, stringField } from "../../../_lib/http";
import { appUserAuthDependencies } from "../../_lib/deps";
import { setAppUserSessionCookie } from "../../_lib/session-cookie";

export const dynamic = "force-dynamic";

/** POST /api/app-auth/two-factor/verify — valide le code 2FA et crée la session. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const token = stringField(body, "token");
    const challengeId = stringField(body, "challengeId");
    const code = stringField(body, "code");
    if (token === undefined || challengeId === undefined || code === undefined) {
      return NextResponse.json({ error: "Code ou lien manquant" }, { status: 400 });
    }
    const result = await verifyAppUserTwoFactor(appUserAuthDependencies(), {
      token,
      challengeId,
      code,
      context: { ip: clientIp(request), userAgent: request.headers.get("user-agent") ?? "" },
    });
    const response = NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, private" },
    });
    setAppUserSessionCookie(response, result.sessionToken, result.expiresAt);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
