import { NextResponse } from "next/server";
import {
  getLinkCollectionBinding,
  listLinkCollectionModels,
  updateLinkCollectionBinding,
} from "@/application/use-cases/links/manage-link-collection";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject } from "../../../_lib/http";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:list");
    const { id } = await context.params;
    const pool = getPool();
    const deps = {
      links: pgChatLinkRepository(pool),
      ficheCollectes: pgFicheCollecteRepository(pool),
    };
    const binding = await getLinkCollectionBinding(deps, actor, id);
    const models = await listLinkCollectionModels(deps, actor);
    return NextResponse.json({ binding, models });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const pool = getPool();
    const binding = await updateLinkCollectionBinding(
      {
        links: pgChatLinkRepository(pool),
        ficheCollectes: pgFicheCollecteRepository(pool),
      },
      actor,
      id,
      body.binding ?? null,
    );
    return NextResponse.json({ ok: true, binding });
  } catch (error) {
    return errorResponse(error);
  }
}
