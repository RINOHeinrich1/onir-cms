import { NextResponse } from "next/server";
import {
  logoutAppUser,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import { errorResponse } from "../../_lib/errors";
import { appUserAuthDependencies } from "../_lib/deps";
import { clearAppUserSessionCookie } from "../_lib/session-cookie";

export const dynamic = "force-dynamic";

/** POST /api/app-auth/logout — révoque la session app_user courante. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    await logoutAppUser(appUserAuthDependencies(), sessionTokenFromHeaders(request.headers));
    const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    clearAppUserSessionCookie(response);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
