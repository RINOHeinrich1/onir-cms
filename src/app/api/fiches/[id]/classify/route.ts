import { NextResponse } from "next/server";
import { withFicheAccess } from "@/application/fiche-access-context";
import {
  assignFicheClass,
  classifyFicheWithAi,
  resolveClassificationAiClient,
} from "@/application/use-cases/classification/manage-classification";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject } from "../../../_lib/http";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Organisation requise" }, { status: 400 });
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const pool = getPool();
    const classes = pgClassificationRepository(pool);
    const fiches = pgFicheRepository(pool);
    const organizationId = actor.organizationId;
    const classId = typeof body?.classId === "string" ? body.classId.trim() : "";
    return withFicheAccess({ kind: "backoffice", organizationId }, async () => {
      const selected =
        classId !== ""
          ? await assignFicheClass({ fiches, classes }, organizationId, id, classId, "user")
          : await classifyFicheWithAi(
              {
                fiches,
                classes,
                ai: await resolveClassificationAiClient(pgAiClientFactory(pool), organizationId),
              },
              organizationId,
              id,
            );
      const fiche = await fiches.findById(organizationId, id);
      return NextResponse.json({ classe: selected, fiche });
    });
  } catch (error) {
    return errorResponse(error);
  }
}
