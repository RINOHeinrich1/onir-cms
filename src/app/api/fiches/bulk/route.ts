import { NextResponse } from "next/server";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is string => typeof entry === "string"))];
}

/** PATCH /api/fiches/bulk — portée et catégories sur une sélection bornée. */
export async function PATCH(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null) {
      return NextResponse.json({ error: "Organisation manquante" }, { status: 403 });
    }
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const ficheIds = strings(body.ficheIds);
    if (ficheIds.length === 0 || ficheIds.length > 500) {
      return NextResponse.json({ error: "Sélection requise (1 à 500 fiches)" }, { status: 400 });
    }
    const scopeMode =
      body.scopeMode === "global" || body.scopeMode === "restricted" || body.scopeMode === "none"
        ? body.scopeMode
        : undefined;
    const chatLinkIds = strings(body.chatLinkIds);
    if (scopeMode === "restricted" && chatLinkIds.length === 0) {
      return NextResponse.json(
        { error: "Sélectionnez au moins un chatbot autorisé" },
        { status: 400 },
      );
    }
    const repo = pgFicheRepository(getPool());
    if (repo.bulkUpdate === undefined) {
      return NextResponse.json({ error: "Action indisponible" }, { status: 503 });
    }
    const updated = await repo.bulkUpdate(actor.organizationId, ficheIds, {
      ...(scopeMode === undefined ? {} : { scopeMode }),
      ...(scopeMode === undefined
        ? {}
        : { chatLinkIds: scopeMode === "restricted" ? chatLinkIds : [] }),
      addCategoryIds: strings(body.addCategoryIds),
      removeCategoryIds: strings(body.removeCategoryIds),
    });
    return NextResponse.json({ updated });
  } catch (error) {
    return errorResponse(error);
  }
}
