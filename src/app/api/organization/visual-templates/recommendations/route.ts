import { NextResponse } from "next/server";
import { ValidationError } from "@/application/errors";
import { listProjectTemplateCatalog } from "@/application/use-cases/visual-templates/project-template-catalog";
import { parseCatalogCriteria } from "@/domain/project-template-catalog";
import { getPool } from "@/infrastructure/db/pool";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { errorResponse } from "../../../_lib/errors";
import { readCatalogBody } from "../../../_lib/project-template-catalog-body";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** Read-only inventory for the active organization, without an intended use. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "visualtemplates:list");
    const entries = await listProjectTemplateCatalog(
      pgProjectTemplateCatalogReader(getPool()),
      actor,
    );
    return NextResponse.json({ entries }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Read-only technical preflight with explicit requirements. No ranking or installation. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "visualtemplates:list");
    const criteria = parseCatalogCriteria(await readCatalogBody(request));
    if (!criteria) throw new ValidationError("Critères catalogue invalides");
    const entries = await listProjectTemplateCatalog(
      pgProjectTemplateCatalogReader(getPool()),
      actor,
      criteria,
    );
    return NextResponse.json({ entries }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}
