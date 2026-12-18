import { NextResponse } from "next/server";
import { ficheResourceMetadata } from "@/app/api/_lib/fiche-resource-metadata";
import {
  assignFicheClass,
  classifyFicheWithAi,
  resolveClassificationAiClient,
} from "@/application/use-cases/classification/manage-classification";
import { createFiche, listFiches } from "@/application/use-cases/fiche/manage-fiches";
import { parseFicheArchiveFilter } from "@/domain/entities/fiche";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFieldDefaultRepository } from "@/infrastructure/db/field-default-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../_lib/errors";
import { readJsonObject } from "../_lib/http";
import { requireRole } from "../_lib/require-user";

export const dynamic = "force-dynamic";

/** GET /api/fiches — liste (US-FICHE-001, lecture tous rôles). */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    const params = new URL(request.url).searchParams;
    const filtre = parseFicheArchiveFilter(params.get("filtre"));
    const lien = params.has("lien") ? (params.get("lien") ?? "") : null;
    const statuts = params.getAll("statut").filter((value) => value !== "");
    const fiches = await listFiches(
      { fiches: pgFicheRepository(getPool()) },
      actor,
      filtre,
      lien,
      statuts.length > 0 ? statuts : null,
    );
    return NextResponse.json({ fiches });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST /api/fiches — création (admin/marketeur). */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    const body = await readJsonObject(request);
    if (body === null) {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const pool = getPool();
    // Le formulaire manuel poste des champs plats : ils constituent
    // directement `data`. Un appel structuré peut passer `data`.
    const input =
      body.data !== undefined &&
      body.data !== null &&
      typeof body.data === "object" &&
      !Array.isArray(body.data)
        ? body
        : { ...body, data: body };
    const fiches = pgFicheRepository(pool);
    const ficheCollectes = pgFicheCollecteRepository(pool);
    let fiche = await createFiche(
      {
        fiches,
        ficheCollectes,
        fieldDefaults: pgFieldDefaultRepository(pool),
        ...(actor.organizationId === null
          ? {}
          : { readResourceMetadata: ficheResourceMetadata(pool, actor.organizationId) }),
      },
      actor,
      input,
    );
    if (
      actor.organizationId !== null &&
      fiche.ficheCollecteId !== undefined &&
      fiche.ficheCollecteId !== null
    ) {
      const model = await ficheCollectes.findById(actor.organizationId, fiche.ficheCollecteId);
      if (model?.retrieval?.mode === "search_v4") {
        const classId = typeof body.classeId === "string" ? body.classeId.trim() : "";
        try {
          const classes = pgClassificationRepository(pool);
          if (classId !== "") {
            await assignFicheClass(
              { fiches, classes },
              actor.organizationId,
              fiche.id,
              classId,
              "user",
            );
          } else {
            await classifyFicheWithAi(
              {
                fiches,
                classes,
                ai: await resolveClassificationAiClient(
                  pgAiClientFactory(pool),
                  actor.organizationId,
                ),
              },
              actor.organizationId,
              fiche.id,
            );
          }
          fiche = (await fiches.findById(actor.organizationId, fiche.id)) ?? fiche;
        } catch (error) {
          console.error(
            "[classification] échec à la création",
            error instanceof Error ? error.message : error,
          );
        }
      }
    }
    return NextResponse.json({ fiche }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
