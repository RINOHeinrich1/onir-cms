import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import {
  type BusinessViewSurface,
  validateAttachmentShape,
} from "@/domain/business-views/runtime-attachment";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; attachmentId: string }> };
function surfaces(v: unknown): BusinessViewSurface[] {
  return Array.isArray(v)
    ? v.filter((x): x is BusinessViewSurface => x === "page" || x === "widget" || x === "chat")
    : [];
}
function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}
function obj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

export async function PATCH(request: Request, context: Ctx): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id, attachmentId } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null) return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
    const pool = getPool();
    const attachments = await pgBusinessViewAttachmentRepository(pool).listForView(
      actor.organizationId,
      id,
    );
    const existing = attachments.find((item) => item.id === attachmentId);
    if (existing === undefined)
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    const nextSurfaces = body.surfaces === undefined ? existing.surfaces : surfaces(body.surfaces);
    const nextColumns =
      body.exposedColumns === undefined ? existing.exposedColumns : strings(body.exposedColumns);
    const nextDefaults =
      body.runtimeDefaults === undefined ? existing.runtimeDefaults : obj(body.runtimeDefaults);
    const shapeErrors = validateAttachmentShape({
      enabled: body.enabled !== false,
      surfaces: nextSurfaces,
      runtimeDefaults: nextDefaults,
      exposedColumns: nextColumns,
    });
    if (shapeErrors.length > 0)
      return NextResponse.json(
        { error: shapeErrors.join(" "), errors: shapeErrors },
        { status: 400 },
      );
    const view = await pgBusinessViewRepository(pool).findById(actor.organizationId, id);
    if (view === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    const updated = await pgBusinessViewAttachmentRepository(pool).upsert({
      id: attachmentId,
      organizationId: actor.organizationId,
      businessViewId: id,
      chatLinkId: existing.chatLinkId,
      enabled: body.enabled !== false,
      surfaces: nextSurfaces,
      parameterBindings: Array.isArray(body.parameterBindings)
        ? (body.parameterBindings as { parameter: string; source: string }[])
        : existing.parameterBindings,
      runtimeDefaults: nextDefaults,
      exposedColumns: nextColumns,
      cacheTtlSeconds:
        typeof body.cacheTtlSeconds === "number" ? body.cacheTtlSeconds : existing.cacheTtlSeconds,
      validatedContractVersion: view.parameterContractVersion ?? 1,
      validatedContractHash: view.parameterContractHash ?? "",
      validatedSemanticHash: view.parameterSemanticHash ?? "",
      createdBy: actor.id,
    });
    return NextResponse.json({ attachment: updated });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: Ctx): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id, attachmentId } = await context.params;
    const updated = await pgBusinessViewAttachmentRepository(getPool()).setEnabled(
      actor.organizationId,
      attachmentId,
      false,
    );
    if (updated === null)
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    void id;
    return NextResponse.json({ attachment: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
