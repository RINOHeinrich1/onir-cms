import { NextResponse } from "next/server";
import { previewTemplateFicheBinding } from "@/application/use-cases/visual-templates/manage-template-fiche-bindings";
import { TemplateFicheError } from "@/domain/template-fiche-mapping";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import {
  pgTemplateFicheBindingRepository,
  pgTemplateFicheReader,
} from "@/infrastructure/db/template-fiche-data-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { errorResponse } from "../../../../_lib/errors";
import { readJsonObject } from "../../../../_lib/http";
import { requireRole } from "../../../../_lib/require-user";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "visualtemplates:create");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const pool = getPool();
    const result = await previewTemplateFicheBinding(
      {
        fiches: pgTemplateFicheBindingRepository(pool),
        models: pgFicheCollecteRepository(pool),
        links: pgChatLinkRepository(pool),
        templates: pgVisualTemplateRepository(pool),
        reader: pgTemplateFicheReader(pool),
      },
      actor,
      id,
      body,
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof TemplateFicheError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 422 });
    }
    return errorResponse(error);
  }
}
