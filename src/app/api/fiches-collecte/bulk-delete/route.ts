import { NextResponse } from "next/server";
import { deleteFicheCollecte } from "@/application/use-cases/fiches-collecte/manage-fiche-collectes";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "fiches_collecte:delete");
    const body = await readJsonObject(request);
    const raw = body?.ids;
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > 100 ||
      raw.some((id) => typeof id !== "string")
    ) {
      return NextResponse.json({ error: "Sélection invalide" }, { status: 400 });
    }
    const ids = [...new Set(raw as string[])];
    const deps = { fiches: pgFicheCollecteRepository(getPool()) };
    let deleted = 0;
    const failed: { id: string; error: string }[] = [];
    for (const id of ids) {
      try {
        await deleteFicheCollecte(deps, actor, id);
        deleted += 1;
      } catch (error) {
        failed.push({
          id,
          error: error instanceof Error ? error.message : "Suppression impossible",
        });
      }
    }
    return NextResponse.json({ deleted, failed });
  } catch (error) {
    return errorResponse(error);
  }
}
