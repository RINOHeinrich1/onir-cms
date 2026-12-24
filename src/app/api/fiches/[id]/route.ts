import { NextResponse } from "next/server";
import { ficheResourceMetadata } from "@/app/api/_lib/fiche-resource-metadata";
import {
  assignFicheClass,
  classifyFicheWithAi,
  resolveClassificationAiClient,
} from "@/application/use-cases/classification/manage-classification";
import {
  deleteTemporaryFiche,
  setFicheArchivee,
  updateFiche,
} from "@/application/use-cases/fiche/manage-fiches";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFieldDefaultRepository } from "@/infrastructure/db/field-default-repository";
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
    const fiches = pgFicheRepository(pool);
    let fiche = await updateFiche(
      {
        fiches,
        ficheCollectes: pgFicheCollecteRepository(pool, { bypassCache: true }),
        fieldDefaults: pgFieldDefaultRepository(pool),
        ...(actor.organizationId === null
          ? {}
          : { readResourceMetadata: ficheResourceMetadata(pool, actor.organizationId) }),
      },
      actor,
      id,
      body,
    );
    const manualClassId = typeof body.classeId === "string" ? body.classeId.trim() : "";
    if (actor.organizationId !== null && manualClassId !== "") {
      await assignFicheClass(
        { fiches, classes: pgClassificationRepository(pool) },
        actor.organizationId,
        fiche.id,
        manualClassId,
        "user",
      );
      fiche = (await fiches.findById(actor.organizationId, fiche.id)) ?? fiche;
    } else if (
      actor.organizationId !== null &&
      body.data !== undefined &&
      fiche.classeId === null &&
      fiche.ficheCollecteId !== undefined &&
      fiche.ficheCollecteId !== null
    ) {
      const model = await pgFicheCollecteRepository(pool).findById(
        actor.organizationId,
        fiche.ficheCollecteId,
      );
      if (model?.retrieval?.mode === "search_v4") {
        try {
          await classifyFicheWithAi(
            {
              fiches,
              classes: pgClassificationRepository(pool),
              ai: await resolveClassificationAiClient(
                pgAiClientFactory(pool),
                actor.organizationId,
              ),
            },
            actor.organizationId,
            fiche.id,
          );
          fiche = (await fiches.findById(actor.organizationId, fiche.id)) ?? fiche;
        } catch (error) {
          console.error(
            "[classification] échec à la modification",
            error instanceof Error ? error.message : error,
          );
        }
      }
    }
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
