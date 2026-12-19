import { NextResponse } from "next/server";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";
import { errorResponse } from "../../_lib/errors";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const repo = pgBusinessViewRepository(getPool());
    const view = await repo.findById(actor.organizationId, id);
    if (view === null) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const executions = await repo.listExecutions(actor.organizationId, id);
    return NextResponse.json({ view, executions });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const pool = getPool();
    const result = await withTenantTransaction(pool, actor.organizationId, (client) =>
      client.query("DELETE FROM business_views WHERE organization_id = $1 AND id = $2", [
        actor.organizationId,
        id,
      ]),
    );
    if (result.rowCount !== 1) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
