import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import { listProjectBusinessViews } from "@/application/use-cases/business-views/list-project-business-views";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Ctx): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const views = await listProjectBusinessViews(
      pgBusinessViewAttachmentRepository(getPool()),
      actor.organizationId,
      id,
    );
    return NextResponse.json({ views });
  } catch (error) {
    return errorResponse(error);
  }
}
