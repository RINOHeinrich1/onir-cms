import { NextResponse } from "next/server";
import { registerAppUser } from "@/application/use-cases/app-users/app-user-auth";
import { chatOtpLimiter } from "@/lib/chat-limiters";
import { errorResponse } from "../../_lib/errors";
import { clientIp, readJsonObject, stringField } from "../../_lib/http";
import { appUserAuthDependencies } from "../_lib/deps";

export const dynamic = "force-dynamic";

/** POST /api/app-auth/register — auto-inscription à une application `registered`. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const token = stringField(body, "token");
    const email = stringField(body, "email");
    if (token === undefined || email === undefined) {
      return NextResponse.json({ error: "Lien ou email manquant" }, { status: 400 });
    }
    const limit = chatOtpLimiter(`${clientIp(request)}:app-auth-register:${token}`);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Trop de demandes, réessayez plus tard" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const nom = stringField(body, "nom");
    const prenom = stringField(body, "prenom");
    const result = await registerAppUser(appUserAuthDependencies(), {
      token,
      email,
      password: body.password,
      ...(nom === undefined ? {} : { nom }),
      ...(prenom === undefined ? {} : { prenom }),
      consentement: body.consentement === true,
      ...(body.profileData !== null &&
      typeof body.profileData === "object" &&
      !Array.isArray(body.profileData)
        ? { profileData: body.profileData as Record<string, unknown> }
        : {}),
      context: { ip: clientIp(request), userAgent: request.headers.get("user-agent") ?? "" },
    });
    return NextResponse.json(result, { status: result.step === "verify_email" ? 201 : 202 });
  } catch (error) {
    return errorResponse(error);
  }
}
