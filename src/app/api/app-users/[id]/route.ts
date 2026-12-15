import { NextResponse } from "next/server";
import { deleteAppUser } from "@/application/use-cases/app-users/delete-app-user";
import { updateAppUser } from "@/application/use-cases/app-users/update-app-user";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** PATCH /api/app-users/[id] — modification partielle (admin/marketeur). */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "app_users:update");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const appUser = await updateAppUser(
      { appUsers: pgAppUserRepository(getPool()) },
      actor,
      id,
      body,
    );
    return NextResponse.json({ appUser });
  } catch (error) {
    return errorResponse(error);
  }
}

/** DELETE /api/app-users/[id] — suppression (admin/marketeur). */
export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "app_users:delete");
    const { id } = await context.params;
    await deleteAppUser({ appUsers: pgAppUserRepository(getPool()) }, actor, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
