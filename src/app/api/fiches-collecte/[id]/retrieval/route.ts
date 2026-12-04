import { NextResponse } from "next/server";
import { updateFicheRetrieval } from "@/application/use-cases/fiches-collecte/manage-fiche-collectes";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject } from "../../../_lib/http";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "fiches_collecte:update");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const fiche = await updateFicheRetrieval(
      { fiches: pgFicheCollecteRepository(getPool()) },
      actor,
      id,
      body,
    );
    return NextResponse.json({ fiche });
  } catch (error) {
    return errorResponse(error);
  }
}
