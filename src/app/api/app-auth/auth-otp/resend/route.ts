import { NextResponse } from "next/server";
import { resendAppUserAuthOtp } from "@/application/use-cases/app-users/app-user-auth";
import { chatOtpLimiter } from "@/lib/chat-limiters";
import { errorResponse } from "../../../_lib/errors";
import { clientIp, readJsonObject, stringField } from "../../../_lib/http";
import { appUserAuthDependencies } from "../../_lib/deps";

export const dynamic = "force-dynamic";

/** POST /api/app-auth/auth-otp/resend — renvoie un code de vérification ou de connexion. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const token = stringField(body, "token");
    const challengeId = stringField(body, "challengeId");
    if (
      token === undefined ||
      challengeId === undefined ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(challengeId)
    ) {
      return NextResponse.json({ error: "Demande de code invalide" }, { status: 400 });
    }
    const limit = chatOtpLimiter(`${clientIp(request)}:app-auth-otp-resend:${token}`);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Trop de demandes, réessayez plus tard" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const result = await resendAppUserAuthOtp(appUserAuthDependencies(), {
      token,
      challengeId,
      context: { ip: clientIp(request), userAgent: request.headers.get("user-agent") ?? "" },
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return errorResponse(error);
  }
}
