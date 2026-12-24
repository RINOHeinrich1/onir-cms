import { NextResponse } from "next/server";
import {
  getRegisteredSessionForLink,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import { errorResponse } from "../../_lib/errors";
import { appUserAuthDependencies } from "../_lib/deps";

export const dynamic = "force-dynamic";

const sessionHeaders = { "Cache-Control": "no-store" };

/** GET /api/app-auth/session?token=<lien> — état public de la session app_user. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const token = new URL(request.url).searchParams.get("token")?.trim() ?? "";
    if (token === "") {
      return NextResponse.json({ authenticated: false }, { headers: sessionHeaders });
    }
    const state = await getRegisteredSessionForLink(
      appUserAuthDependencies(),
      token,
      sessionTokenFromHeaders(request.headers),
    );
    if (state === null) {
      return NextResponse.json({ authenticated: false }, { headers: sessionHeaders });
    }
    return NextResponse.json(
      {
        authenticated: true,
        user: {
          appUserId: state.appUser.id,
          email: state.appUser.email,
          nom: state.appUser.nom,
          prenom: state.appUser.prenom,
        },
        registration: {
          active: state.registration.active,
          expiresAt: state.registration.expiresAt,
        },
      },
      { headers: sessionHeaders },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
