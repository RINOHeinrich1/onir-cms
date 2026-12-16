import { NextResponse } from "next/server";
import { createAppUser } from "@/application/use-cases/app-users/create-app-user";
import { listAppUsers } from "@/application/use-cases/app-users/list-app-users";
import { parseAppUserOriginFilter } from "@/domain/entities/app-user";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../_lib/errors";
import { readJsonObject } from "../_lib/http";
import { requireRole } from "../_lib/require-user";

export const dynamic = "force-dynamic";

/** GET /api/app-users — liste (US-APP_USER-001, lecture tous rôles). */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "app_users:list");
    const params = new URL(request.url).searchParams;
    const origine = parseAppUserOriginFilter(params.get("origine"));
    const linkId = params.get("linkId")?.trim() || null;
    const appUsers = await listAppUsers(
      { appUsers: pgAppUserRepository(getPool()) },
      actor,
      origine,
      linkId,
    );
    return NextResponse.json({ appUsers });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST /api/app-users — création (admin/marketeur). */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "app_users:create");
    const body = await readJsonObject(request);
    if (body === null) {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const appUser = await createAppUser({ appUsers: pgAppUserRepository(getPool()) }, actor, body);
    return NextResponse.json({ appUser }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
