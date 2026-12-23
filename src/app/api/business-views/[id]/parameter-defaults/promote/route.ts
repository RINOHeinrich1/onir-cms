import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import { validateAttachmentRuntimeDefaults } from "@/domain/business-views/runtime-attachment";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

function extractDefinitions(plan: unknown): BusinessViewParameterDefinition[] {
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return [];
  const env = plan as Record<string, unknown>;
  const body =
    env.plan !== null && typeof env.plan === "object" && !Array.isArray(env.plan)
      ? (env.plan as Record<string, unknown>)
      : env;
  return Array.isArray(body.parameters)
    ? (body.parameters as BusinessViewParameterDefinition[])
    : [];
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { defaults?: unknown };
    if (
      body.defaults === null ||
      typeof body.defaults !== "object" ||
      Array.isArray(body.defaults)
    ) {
      return NextResponse.json({ error: "Valeurs par défaut invalides." }, { status: 400 });
    }
    const repo = pgBusinessViewRepository(getPool());
    const view = await repo.findById(actor.organizationId, id);
    if (view === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    const definitions = extractDefinitions(view.plan);
    const submitted = body.defaults as Record<string, unknown>;
    const defaultErrors = validateAttachmentRuntimeDefaults(definitions, submitted);
    if (defaultErrors.length > 0) {
      return NextResponse.json(
        { error: defaultErrors.join(" "), errors: defaultErrors },
        { status: 400 },
      );
    }
    const runtimeDefaults: Record<string, unknown> = { ...(view.runtimeDefaults ?? {}) };
    for (const [name, value] of Object.entries(submitted)) {
      runtimeDefaults[name] = value;
    }
    const effectiveErrors = validateAttachmentRuntimeDefaults(definitions, runtimeDefaults);
    if (effectiveErrors.length > 0) {
      return NextResponse.json(
        { error: effectiveErrors.join(" "), errors: effectiveErrors },
        { status: 400 },
      );
    }
    if (repo.publishParameterContract === undefined) {
      return NextResponse.json({ error: "Publication indisponible" }, { status: 501 });
    }
    const publication = await repo.publishParameterContract({
      organizationId: actor.organizationId,
      businessViewId: id,
      definitions,
      promotion: {
        expectedVersion: view.parameterContractVersion ?? 1,
        names: Object.keys(submitted),
      },
      runtimeDefaults,
      createdBy: actor.id,
    });
    if (publication === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    return NextResponse.json({ ok: true, published: publication });
  } catch (error) {
    return errorResponse(error);
  }
}
