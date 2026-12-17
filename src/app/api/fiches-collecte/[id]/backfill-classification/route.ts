import { NextResponse } from "next/server";
import {
  classifyUnclassifiedFichesForModel,
  resolveClassificationAiClient,
} from "@/application/use-cases/classification/manage-classification";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Organisation requise" }, { status: 400 });
    const { id } = await context.params;
    const pool = getPool();
    const model = await pgFicheCollecteRepository(pool).findById(actor.organizationId, id);
    if (model === null) return NextResponse.json({ error: "Modèle introuvable" }, { status: 404 });
    if (model.retrieval?.mode !== "search_v4")
      return NextResponse.json({ error: "Le modèle n’est pas en search_v4" }, { status: 400 });
    const stats = await classifyUnclassifiedFichesForModel(
      {
        fiches: pgFicheRepository(pool),
        classes: pgClassificationRepository(pool),
        ai: await pgAiClientFactory(pool).optionalTarget({
          organizationId: actor.organizationId,
          aiProviderId: null,
          aiModel: null,
        }),
      },
      actor.organizationId,
      model.id,
    );
    return NextResponse.json(stats);
  } catch (error) {
    return errorResponse(error);
  }
}
