import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  type BusinessViewSurface,
  businessViewOutputColumns,
  validateAttachmentConfiguration,
} from "@/domain/business-views/runtime-attachment";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; attachmentId: string }> };
function surfaces(v: unknown): BusinessViewSurface[] | null {
  if (!Array.isArray(v)) return null;
  if (!v.every((x) => x === "page" || x === "widget" || x === "chat")) return null;
  return v as BusinessViewSurface[];
}
function strings(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return null;
  return v as string[];
}
function obj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function bindings(v: unknown): { parameter?: unknown; source?: unknown }[] | null {
  if (!Array.isArray(v)) return null;
  if (!v.every((item) => item !== null && typeof item === "object" && !Array.isArray(item)))
    return null;
  return v as { parameter?: unknown; source?: unknown }[];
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
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
      return NextResponse.json({ error: "État actif invalide." }, { status: 400 });
    }
    const parsedSurfaces = body.surfaces === undefined ? null : surfaces(body.surfaces);
    if (body.surfaces !== undefined && parsedSurfaces === null) {
      return NextResponse.json({ error: "Surfaces invalides." }, { status: 400 });
    }
    const parsedColumns = body.exposedColumns === undefined ? null : strings(body.exposedColumns);
    if (body.exposedColumns !== undefined && parsedColumns === null) {
      return NextResponse.json({ error: "Colonnes exposées invalides." }, { status: 400 });
    }
    const parsedDefaults = body.runtimeDefaults === undefined ? null : obj(body.runtimeDefaults);
    if (body.runtimeDefaults !== undefined && parsedDefaults === null) {
      return NextResponse.json({ error: "Valeurs par défaut invalides." }, { status: 400 });
    }
    const parsedBindings =
      body.parameterBindings === undefined ? null : bindings(body.parameterBindings);
    if (body.parameterBindings !== undefined && parsedBindings === null) {
      return NextResponse.json({ error: "Bindings de paramètres invalides." }, { status: 400 });
    }
    if (
      body.cacheTtlSeconds !== undefined &&
      (typeof body.cacheTtlSeconds !== "number" ||
        !Number.isInteger(body.cacheTtlSeconds) ||
        body.cacheTtlSeconds < 0 ||
        body.cacheTtlSeconds > 3600)
    ) {
      return NextResponse.json({ error: "Durée du cache invalide." }, { status: 400 });
    }
    const nextSurfaces = parsedSurfaces ?? existing.surfaces;
    const nextColumns = parsedColumns ?? existing.exposedColumns;
    const nextDefaults = parsedDefaults ?? existing.runtimeDefaults;
    const nextBindings = parsedBindings ?? existing.parameterBindings;
    const nextTtl =
      typeof body.cacheTtlSeconds === "number" ? body.cacheTtlSeconds : existing.cacheTtlSeconds;
    const nextEnabled = typeof body.enabled === "boolean" ? body.enabled : existing.enabled;
    const view = await pgBusinessViewRepository(pool).findById(actor.organizationId, id);
    if (view === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    const patchPlan =
      view.plan !== null && typeof view.plan === "object" && !Array.isArray(view.plan)
        ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
        : {};
    const patchDefs = Array.isArray(patchPlan.parameters)
      ? (patchPlan.parameters as BusinessViewParameterDefinition[])
      : [];
    const configErrors = validateAttachmentConfiguration({
      definitions: patchDefs,
      viewColumns: businessViewOutputColumns(view.plan),
      surfaces: nextSurfaces,
      runtimeDefaults: nextDefaults,
      exposedColumns: nextColumns,
      parameterBindings: nextBindings,
      cacheTtlSeconds: nextTtl,
    });
    if (configErrors.length > 0) {
      return NextResponse.json(
        { error: configErrors.join(" "), errors: configErrors },
        { status: 400 },
      );
    }
    const updated = await pgBusinessViewAttachmentRepository(pool).upsert({
      id: attachmentId,
      organizationId: actor.organizationId,
      businessViewId: id,
      chatLinkId: existing.chatLinkId,
      enabled: nextEnabled,
      surfaces: nextSurfaces,
      parameterBindings: nextBindings as { parameter: string; source: string }[],
      runtimeDefaults: nextDefaults,
      exposedColumns: nextColumns,
      cacheTtlSeconds: nextTtl,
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
    const repo = pgBusinessViewAttachmentRepository(getPool());
    const existing = (await repo.listForView(actor.organizationId, id)).find(
      (item) => item.id === attachmentId,
    );
    if (existing === undefined)
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    const updated = await repo.setEnabled(actor.organizationId, attachmentId, false);
    if (updated === null)
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    return NextResponse.json({ attachment: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
