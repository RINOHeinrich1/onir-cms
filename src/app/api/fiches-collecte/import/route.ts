import { NextResponse } from "next/server";
import { importFicheModel } from "@/application/use-cases/fiches-collecte/import-fiche-model";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "fiches_collecte:create");
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Bundle JSON requis" }, { status: 400 });
    const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
    const result = await importFicheModel(
      { fiches: pgFicheCollecteRepository(getPool()) },
      actor,
      body,
      dryRun,
    );
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
