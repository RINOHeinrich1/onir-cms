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
      enabled: typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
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
    const patchPlan =
      view.plan !== null && typeof view.plan === "object"
        ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
        : {};
    const patchDefs = Array.isArray(patchPlan.parameters)
      ? (patchPlan.parameters as { name: string; allowedSources?: string[] }[])
      : [];
    const patchBindings = Array.isArray(body.parameterBindings)
      ? (body.parameterBindings as { parameter?: unknown; source?: unknown }[])
      : [];
    for (const binding of patchBindings) {
      if (typeof binding.parameter !== "string" || typeof binding.source !== "string")
        return NextResponse.json({ error: "Binding de paramètre invalide." }, { status: 400 });
      const def = patchDefs.find((d) => d.name === binding.parameter);
      if (def === undefined)
        return NextResponse.json(
          { error: `Paramètre inconnu dans le binding : ${binding.parameter}` },
          { status: 400 },
        );
      const allowed = def.allowedSources ?? ["runtime"];
      if (!allowed.includes(binding.source))
        return NextResponse.json(
          { error: `Source non autorisée pour ${binding.parameter} : ${binding.source}` },
          { status: 400 },
        );
    }
    const updated = await pgBusinessViewAttachmentRepository(pool).upsert({
      id: attachmentId,
      organizationId: actor.organizationId,
      businessViewId: id,
      chatLinkId: existing.chatLinkId,
      enabled: typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
      surfaces: nextSurfaces,
      parameterBindings: Array.isArray(body.parameterBindings)
        ? (body.parameterBindings as { parameter: string; source: string }[])
        : existing.parameterBindings,
      runtimeDefaults: nextDefaults,
      exposedColumns: nextColumns,
      cacheTtlSeconds:
        typeof body.cacheTtlSeconds === "number" ? body.cacheTtlSeconds : existing.cacheTtlSeconds,
      validatedContractVersion: existing.validatedContractVersion,
      validatedContractHash: existing.validatedContractHash,
      validatedSemanticHash: existing.validatedSemanticHash,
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
