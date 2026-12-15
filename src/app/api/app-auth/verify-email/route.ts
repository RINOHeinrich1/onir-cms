import { NextResponse } from "next/server";
import { verifyAppUserEmail } from "@/application/use-cases/app-users/app-user-auth";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject, stringField } from "../../_lib/http";
import { appUserAuthDependencies } from "../_lib/deps";

export const dynamic = "force-dynamic";

/** POST /api/app-auth/verify-email — vérifie le code d'inscription. */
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
    const result = await verifyAppUserEmail(appUserAuthDependencies(), {
      token,
      challengeId,
      code,
    });
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
