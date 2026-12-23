import { NextResponse } from "next/server";
import {
  listTemplateFicheBindings,
  publishTemplateFicheBinding,
} from "@/application/use-cases/visual-templates/manage-template-fiche-bindings";
import { publishTemplateBusinessViewBinding } from "@/application/use-cases/visual-templates/publish-template-business-view-binding";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateFicheBindingRepository } from "@/infrastructure/db/template-fiche-data-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject } from "../../../_lib/http";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

function deps() {
  const pool = getPool();
  return {
    fiches: pgTemplateFicheBindingRepository(pool),
    models: pgFicheCollecteRepository(pool),
    links: pgChatLinkRepository(pool),
    templates: pgVisualTemplateRepository(pool),
    attachments: pgBusinessViewAttachmentRepository(pool),
    views: pgBusinessViewRepository(pool),
  };
}

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "visualtemplates:read");
    const { id } = await context.params;
    const url = new URL(request.url);
    const version = url.searchParams.get("version") ?? "";
    const linkId = url.searchParams.get("linkId");
    const surface = url.searchParams.get("surface");
    if (version === "") return NextResponse.json({ error: "Version requise" }, { status: 400 });
    const result = await listTemplateFicheBindings(
      deps(),
      actor,
      id,
      version,
      linkId === null || linkId === "" ? null : linkId,
      surface,
    );
    const businessViewBindings: Record<string, string> = Object.create(null);
    if (actor.organizationId && linkId && (surface === "page" || surface === "widget")) {
      const { templates, attachments } = deps();
      const organizationId = actor.organizationId;
      const v = await templates.findVersionForOrganization(organizationId, id, version);
      if (v) {
        for (const contract of result.contracts) {
          if (contract.provider !== "business_view") continue;
          const rows = await attachments.listTemplateBindings(
            organizationId,
            v.id,
            contract.key,
            surface,
          );
          const binding = rows.find((b) => b.linkId === linkId);
          if (binding) businessViewBindings[contract.key] = binding.attachmentId;
        }
      }
    }
    return NextResponse.json({ ...result, businessViewBindings });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "visualtemplates:create");
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const binding =
      body.provider === "business_view"
        ? await publishTemplateBusinessViewBinding(deps(), actor, id, body)
        : await publishTemplateFicheBinding(deps(), actor, id, body);
    return NextResponse.json({ binding });
  } catch (error) {
    return errorResponse(error);
  }
}
