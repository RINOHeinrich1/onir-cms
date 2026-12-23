import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import { listViewAttachments } from "@/application/use-cases/business-views/list-view-attachments";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  type BusinessViewSurface,
  businessViewOutputColumns,
  validateAttachmentConfiguration,
} from "@/domain/business-views/runtime-attachment";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

function parseSurfaces(value: unknown): BusinessViewSurface[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => item === "page" || item === "widget" || item === "chat")) return null;
  return value as BusinessViewSurface[];
}
function parseStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return null;
  return value as string[];
}
function parseObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function parseBindings(value: unknown): { parameter?: unknown; source?: unknown }[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => item !== null && typeof item === "object" && !Array.isArray(item)))
    return null;
  return value as { parameter?: unknown; source?: unknown }[];
}

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const attachments = await listViewAttachments(
      pgBusinessViewAttachmentRepository(getPool()),
      actor.organizationId,
      id,
    );
    return NextResponse.json({ attachments });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null || typeof body.chatLinkId !== "string" || body.chatLinkId === "") {
      return NextResponse.json({ error: "Le projet IA est obligatoire." }, { status: 400 });
    }
    const repo = pgBusinessViewRepository(getPool());
    const view = await repo.findById(actor.organizationId, id);
    if (view === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    const chatLink = await pgChatLinkRepository(getPool()).findById(
      actor.organizationId,
      body.chatLinkId,
    );
    if (chatLink === null)
      return NextResponse.json({ error: "Projet IA introuvable" }, { status: 404 });
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
      return NextResponse.json({ error: "État actif invalide." }, { status: 400 });
    }
    if (body.surfaces !== undefined) {
      if (parseSurfaces(body.surfaces) === null) {
        return NextResponse.json({ error: "Surfaces invalides." }, { status: 400 });
      }
    }
    if (body.exposedColumns !== undefined && parseStringArray(body.exposedColumns) === null) {
      return NextResponse.json({ error: "Colonnes exposées invalides." }, { status: 400 });
    }
    if (body.runtimeDefaults !== undefined && parseObject(body.runtimeDefaults) === null) {
      return NextResponse.json({ error: "Valeurs par défaut invalides." }, { status: 400 });
    }
    if (body.parameterBindings !== undefined && parseBindings(body.parameterBindings) === null) {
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
    const surfaceList = body.surfaces === undefined ? [] : (parseSurfaces(body.surfaces) ?? []);
    const runtimeDefaults =
      body.runtimeDefaults === undefined ? {} : (parseObject(body.runtimeDefaults) ?? {});
    const exposedColumns =
      body.exposedColumns === undefined ? [] : (parseStringArray(body.exposedColumns) ?? []);
    const bindingInput =
      body.parameterBindings === undefined ? [] : (parseBindings(body.parameterBindings) ?? []);
    const planBody =
      view.plan !== null && typeof view.plan === "object" && !Array.isArray(view.plan)
        ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
        : {};
    const defs = Array.isArray(planBody.parameters)
      ? (planBody.parameters as BusinessViewParameterDefinition[])
      : [];
    const configErrors = validateAttachmentConfiguration({
      definitions: defs,
      viewColumns: businessViewOutputColumns(view.plan),
      surfaces: surfaceList,
      runtimeDefaults,
      exposedColumns,
      parameterBindings: bindingInput,
      cacheTtlSeconds: typeof body.cacheTtlSeconds === "number" ? body.cacheTtlSeconds : 60,
    });
    if (configErrors.length > 0) {
      return NextResponse.json(
        { error: configErrors.join(" "), errors: configErrors },
        { status: 400 },
      );
    }
    const created = await pgBusinessViewAttachmentRepository(getPool()).upsert({
      organizationId: actor.organizationId,
      businessViewId: id,
      chatLinkId: body.chatLinkId,
      enabled: body.enabled !== false,
      surfaces: surfaceList,
      parameterBindings: bindingInput as { parameter: string; source: string }[],
      runtimeDefaults,
      exposedColumns,
      cacheTtlSeconds: typeof body.cacheTtlSeconds === "number" ? body.cacheTtlSeconds : 60,
      validatedContractVersion: view.parameterContractVersion ?? 1,
      validatedContractHash: view.parameterContractHash ?? "",
      validatedSemanticHash: view.parameterSemanticHash ?? "",
      createdBy: actor.id,
    });
    return NextResponse.json({ attachment: created }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
