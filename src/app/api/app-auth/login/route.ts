import { NextResponse } from "next/server";
import { loginAppUser } from "@/application/use-cases/app-users/app-user-auth";
import { chatOtpLimiter } from "@/lib/chat-limiters";
import { errorResponse } from "../../_lib/errors";
import { clientIp, readJsonObject, stringField } from "../../_lib/http";
import { appUserAuthDependencies } from "../_lib/deps";
import { setAppUserSessionCookie } from "../_lib/session-cookie";

export const dynamic = "force-dynamic";

/** POST /api/app-auth/login — connexion email/mot de passe, puis 2FA si exigée. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const token = stringField(body, "token");
    const email = stringField(body, "email");
    if (token === undefined || email === undefined) {
      return NextResponse.json({ error: "Lien ou email manquant" }, { status: 400 });
    }
    const limit = chatOtpLimiter(`${clientIp(request)}:app-auth-login:${token}`);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Trop de tentatives, réessayez plus tard" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const result = await loginAppUser(appUserAuthDependencies(), {
      token,
      email,
      password: body.password,
      context: { ip: clientIp(request), userAgent: request.headers.get("user-agent") ?? "" },
    });
    const response = NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, private" },
    });
    if (result.step === "authenticated") {
      setAppUserSessionCookie(response, result.sessionToken, result.expiresAt);
    }
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
