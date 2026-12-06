import { NextResponse } from "next/server";
import { exportFicheModel } from "@/application/use-cases/fiches-collecte/export-fiche-model";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const actor = await requireRole(request, "fiches_collecte:read");
    const { id } = await context.params;
    const bundle = await exportFicheModel(
      { fiches: pgFicheCollecteRepository(getPool()) },
      actor,
      id,
    );
    return new NextResponse(JSON.stringify(bundle, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${bundle.rootKey}.fiche-model.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
