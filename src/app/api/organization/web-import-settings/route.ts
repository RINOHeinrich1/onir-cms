import { NextResponse } from "next/server";
import {
  getWebImportSettings,
  updateWebImportSettings,
} from "@/application/use-cases/organizations/manage-web-import-settings";
import { pgOrganizationWebImportSettingsRepository } from "@/infrastructure/db/organization-web-import-settings-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

function repo() {
  return pgOrganizationWebImportSettingsRepository(getPool());
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "ai:list");
    const settings = await getWebImportSettings({ settings: repo() }, actor);
    return NextResponse.json({ settings });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "ai:manage");
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const settings = await updateWebImportSettings({ settings: repo() }, actor, body);
    return NextResponse.json({ settings });
  } catch (error) {
    return errorResponse(error);
  }
}
