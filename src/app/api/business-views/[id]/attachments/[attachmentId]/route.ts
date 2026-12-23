import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  type BusinessViewSurface,
  businessViewOutputColumns,
  validateAttachmentConfiguration,
} from "@/domain/business-views/runtime-attachment";
import {
  lockAttachmentForViewInTransaction,
  setAttachmentEnabledForViewInTransaction,
  updateAttachmentConfigurationInTransaction,
} from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { lockBusinessViewForRevalidationInTransaction } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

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
    let expectedUpdatedAt: number | null = null;
    if (body.expectedUpdatedAt !== undefined) {
      if (typeof body.expectedUpdatedAt !== "string") {
        return NextResponse.json({ error: "Version de l’attachement invalide." }, { status: 400 });
      }
      const parsed = Date.parse(body.expectedUpdatedAt);
      if (Number.isNaN(parsed)) {
        return NextResponse.json({ error: "Version de l’attachement invalide." }, { status: 400 });
      }
      expectedUpdatedAt = parsed;
    }
    const organizationId = actor.organizationId;
    const outcome = await withTenantTransaction(getPool(), organizationId, async (client) => {
      const view = await lockBusinessViewForRevalidationInTransaction(client, organizationId, id);
      if (view === null) return { kind: "view_not_found" as const };
      const existing = await lockAttachmentForViewInTransaction(
        client,
        organizationId,
        id,
        attachmentId,
      );
      if (existing === null) return { kind: "attachment_not_found" as const };
      if (expectedUpdatedAt !== null && expectedUpdatedAt !== Date.parse(existing.updatedAt)) {
        return { kind: "conflict" as const };
      }
      const nextSurfaces = parsedSurfaces ?? existing.surfaces;
      const nextColumns = parsedColumns ?? existing.exposedColumns;
      const nextDefaults = parsedDefaults ?? existing.runtimeDefaults;
      const nextBindings = parsedBindings ?? existing.parameterBindings;
      const nextTtl =
        typeof body.cacheTtlSeconds === "number" ? body.cacheTtlSeconds : existing.cacheTtlSeconds;
      const nextEnabled = typeof body.enabled === "boolean" ? body.enabled : existing.enabled;
      const planBody =
        view.plan !== null && typeof view.plan === "object" && !Array.isArray(view.plan)
          ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
          : {};
      const definitions = Array.isArray(planBody.parameters)
        ? (planBody.parameters as BusinessViewParameterDefinition[])
        : [];
      const errors = validateAttachmentConfiguration({
        definitions,
        viewColumns: businessViewOutputColumns(view.plan),
        surfaces: nextSurfaces,
        runtimeDefaults: nextDefaults,
        exposedColumns: nextColumns,
        parameterBindings: nextBindings,
        cacheTtlSeconds: nextTtl,
      });
      if (errors.length > 0) return { kind: "invalid" as const, errors };
      const updated = await updateAttachmentConfigurationInTransaction(client, {
        id: attachmentId,
        organizationId,
        enabled: nextEnabled,
        surfaces: nextSurfaces,
        parameterBindings: nextBindings as { parameter: string; source: string }[],
        runtimeDefaults: nextDefaults,
        exposedColumns: nextColumns,
        cacheTtlSeconds: nextTtl,
      });
      if (updated === null) return { kind: "attachment_not_found" as const };
      return { kind: "ok" as const, updated };
    });
    if (outcome.kind === "view_not_found")
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    if (outcome.kind === "attachment_not_found")
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    if (outcome.kind === "conflict")
      return NextResponse.json(
        { error: "Attachement modifié entre-temps. Rechargez avant d’enregistrer." },
        { status: 409 },
      );
    if (outcome.kind === "invalid") {
      return NextResponse.json(
        { error: outcome.errors.join(" "), errors: outcome.errors },
        { status: 400 },
      );
    }
    return NextResponse.json({ attachment: outcome.updated });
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
    const organizationId = actor.organizationId;
    const updated = await withTenantTransaction(getPool(), organizationId, async (client) => {
      const view = await lockBusinessViewForRevalidationInTransaction(client, organizationId, id);
      if (view === null) return null;
      return setAttachmentEnabledForViewInTransaction(
        client,
        organizationId,
        id,
        attachmentId,
        false,
      );
    });
    if (updated === null)
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    return NextResponse.json({ attachment: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
