import { NextResponse } from "next/server";
import { ficheResourceMetadata } from "@/app/api/_lib/fiche-resource-metadata";
import {
  deleteTemporaryFiche,
  setFicheArchivee,
  updateFiche,
} from "@/application/use-cases/fiche/manage-fiches";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** PATCH /api/fiches/[id] — archivage / désarchivage (US-FICHE-002, admin/marketeur). */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    if (
      typeof body.archivee === "boolean" &&
      body.data === undefined &&
      body.scopeMode === undefined &&
      body.chatLinkIds === undefined
    ) {
      const fiche = await setFicheArchivee(
        { fiches: pgFicheRepository(getPool()) },
        actor,
        id,
        body.archivee,
      );
      return NextResponse.json({ fiche });
    }
    const pool = getPool();
    const fiche = await updateFiche(
      {
        fiches: pgFicheRepository(pool),
        ...(actor.organizationId === null
          ? {}
          : { readResourceMetadata: ficheResourceMetadata(pool, actor.organizationId) }),
      },
      actor,
      id,
      body,
    );
    return NextResponse.json({ fiche });
  } catch (error) {
    return errorResponse(error);
  }
}

/** DELETE — uniquement les fiches temporaires appartenant à l'appelant. */
export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    const { id } = await context.params;
    const deleted = await deleteTemporaryFiche({ fiches: pgFicheRepository(getPool()) }, actor, id);
    return NextResponse.json({ deleted });
  } catch (error) {
    return errorResponse(error);
  }
}
