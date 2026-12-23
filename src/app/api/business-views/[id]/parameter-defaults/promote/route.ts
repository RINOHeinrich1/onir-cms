import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import { validateBusinessViewParameterValue } from "@/domain/business-views/validation";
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
    const byName = new Map(definitions.map((definition) => [definition.name, definition]));
    const submitted = body.defaults as Record<string, unknown>;
    const runtimeDefaults: Record<string, unknown> = { ...(view.runtimeDefaults ?? {}) };
    for (const [name, value] of Object.entries(submitted)) {
      const definition = byName.get(name);
      if (definition === undefined) {
        return NextResponse.json({ error: `Paramètre inconnu : ${name}` }, { status: 400 });
      }
      const sources = definition.allowedSources ?? ["runtime"];
      if (sources.includes("system") || sources.includes("actor")) {
        return NextResponse.json(
          { error: `Valeur par défaut interdite pour ${name}.` },
          { status: 400 },
        );
      }
      if (!validateBusinessViewParameterValue(definition, value)) {
        return NextResponse.json(
          { error: `Valeur par défaut invalide pour ${name}.` },
          { status: 400 },
        );
      }
      runtimeDefaults[name] = value;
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
