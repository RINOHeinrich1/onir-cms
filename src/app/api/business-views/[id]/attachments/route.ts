import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import { listViewAttachments } from "@/application/use-cases/business-views/list-view-attachments";
import {
  type BusinessViewSurface,
  validateAttachmentShape,
} from "@/domain/business-views/runtime-attachment";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

function surfaces(value: unknown): BusinessViewSurface[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is BusinessViewSurface => item === "page" || item === "widget" || item === "chat",
  );
}
function strArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}
function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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
    const surfaceList = surfaces(body.surfaces);
    const runtimeDefaults = obj(body.runtimeDefaults);
    const exposedColumns = strArray(body.exposedColumns);
    const shapeErrors = validateAttachmentShape({
      enabled: body.enabled !== false,
      surfaces: surfaceList,
      runtimeDefaults,
      exposedColumns,
    });
    if (shapeErrors.length > 0)
      return NextResponse.json(
        { error: shapeErrors.join(" "), errors: shapeErrors },
        { status: 400 },
      );
    if (runtimeDefaults && Object.keys(runtimeDefaults).length > 0) {
      const plan =
        view.plan !== null && typeof view.plan === "object"
          ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
          : {};
      const defs = Array.isArray(plan.parameters)
        ? (plan.parameters as { name: string; allowedSources?: string[] }[])
        : [];
      for (const name of Object.keys(runtimeDefaults)) {
        const def = defs.find((d) => d.name === name);
        if (def === undefined)
          return NextResponse.json({ error: `Paramètre inconnu : ${name}` }, { status: 400 });
        const sources = def.allowedSources ?? ["runtime"];
        if (sources.includes("system") || sources.includes("actor"))
          return NextResponse.json(
            { error: `Valeur par défaut interdite pour ${name}.` },
            { status: 400 },
          );
      }
    }
    const planBody =
      view.plan !== null && typeof view.plan === "object"
        ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
        : {};
    const defsForBindings = Array.isArray(planBody.parameters)
      ? (planBody.parameters as { name: string; allowedSources?: string[] }[])
      : [];
    const bindingInput = Array.isArray(body.parameterBindings)
      ? (body.parameterBindings as { parameter?: unknown; source?: unknown }[])
      : [];
    for (const binding of bindingInput) {
      if (typeof binding.parameter !== "string" || typeof binding.source !== "string")
        return NextResponse.json({ error: "Binding de paramètre invalide." }, { status: 400 });
      const def = defsForBindings.find((d) => d.name === binding.parameter);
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
    const created = await pgBusinessViewAttachmentRepository(getPool()).upsert({
      organizationId: actor.organizationId,
      businessViewId: id,
      chatLinkId: body.chatLinkId,
      enabled: body.enabled !== false,
      surfaces: surfaceList,
      parameterBindings: Array.isArray(body.parameterBindings)
        ? (body.parameterBindings as { parameter: string; source: string }[])
        : [],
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
