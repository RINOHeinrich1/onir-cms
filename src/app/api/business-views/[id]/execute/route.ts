import { NextResponse } from "next/server";
import {
  type BusinessViewScopeInput,
  loadBusinessViewCatalog,
} from "@/application/use-cases/business-views/catalog-loader";
import { resolveBusinessViewRuntimeParameters } from "@/application/use-cases/business-views/resolve-runtime-parameters";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import { pgBusinessViewExecutor } from "@/infrastructure/db/business-views/readonly-executor";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../../_lib/errors";
import { readJsonObject } from "../../../_lib/http";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

function isScope(value: unknown): value is BusinessViewScopeInput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    (record.type === "projects" || record.type === "models") &&
    Array.isArray(record.ids) &&
    record.ids.length > 0 &&
    record.ids.every((id) => typeof id === "string")
  );
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const pool = getPool();
    const repo = pgBusinessViewRepository(pool);
    const view = await repo.findById(actor.organizationId, id);
    if (view === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    if (!isScope(view.scope))
      return NextResponse.json({ error: "Périmètre invalide" }, { status: 400 });
    const loaded = await loadBusinessViewCatalog(pool, actor.organizationId, view.scope);
    const storedEnvelope =
      view.plan !== null && typeof view.plan === "object" && !Array.isArray(view.plan)
        ? (view.plan as Record<string, unknown>)
        : {};
    const storedBody =
      storedEnvelope.plan !== null &&
      typeof storedEnvelope.plan === "object" &&
      !Array.isArray(storedEnvelope.plan)
        ? (storedEnvelope.plan as Record<string, unknown>)
        : storedEnvelope;
    const definitions = Array.isArray(storedBody.parameters)
      ? (storedBody.parameters as BusinessViewParameterDefinition[])
      : [];
    const runtimeInput =
      body?.parameters !== null &&
      typeof body?.parameters === "object" &&
      !Array.isArray(body.parameters)
        ? (body.parameters as Record<string, unknown>)
        : {};
    const systemCandidates: Record<string, unknown> = {
      organizationId: actor.organizationId,
      now: new Date().toISOString(),
      today: new Date().toISOString().slice(0, 10),
    };
    const actorCandidates: Record<string, unknown> = { actorId: actor.id };
    const system: Record<string, unknown> = {};
    const actorValues: Record<string, unknown> = {};
    for (const definition of definitions) {
      const allowed = definition.allowedSources ?? ["runtime"];
      if (allowed.includes("system") && Object.hasOwn(systemCandidates, definition.name))
        system[definition.name] = systemCandidates[definition.name];
      if (allowed.includes("actor") && Object.hasOwn(actorCandidates, definition.name))
        actorValues[definition.name] = actorCandidates[definition.name];
    }
    const resolved = resolveBusinessViewRuntimeParameters({
      definitions,
      runtimeDefaultsView: view.runtimeDefaults ?? {},
      sources: { system, actor: actorValues, runtime: runtimeInput },
    });
    if (!resolved.ok) {
      return NextResponse.json(
        { error: "Paramètres invalides", errors: resolved.errors },
        { status: 422 },
      );
    }
    const parameterValues = resolved.value.values;
    const storedPlan = view.plan as Record<string, unknown>;
    const isEnvelope =
      storedPlan.dslVersion === 1 &&
      storedPlan.kind === "plan" &&
      storedPlan.plan !== null &&
      typeof storedPlan.plan === "object";
    const planToCompile: BusinessViewPlan = isEnvelope
      ? (view.plan as BusinessViewPlan)
      : {
          dslVersion: 1,
          kind: "plan",
          plan: view.plan as BusinessViewPlan["plan"],
          testVariables: view.testVariables,
        };
    const compiled = compileBusinessViewPlan({
      plan: planToCompile,
      catalog: loaded.catalog,
      organizationId: actor.organizationId,
      parameterValues,
    });
    if (!compiled.ok) {
      await repo.updateStatus(actor.organizationId, id, "stale");
      return NextResponse.json(
        { error: "Le calcul doit être recompilé.", errors: compiled.errors.map(({ code }) => ({ code })) },
        { status: 409 },
      );
    }
    const executor = pgBusinessViewExecutor(pool);
    const outcome = await executor.execute({
      organizationId: actor.organizationId,
      sql: compiled.value.sql,
      compiled: compiled.value,
      parameters: resolved.value.maskedValues,
      maxRows: loaded.catalog.maxLimit,
    });
    const execution = outcome.status === "error" ? {
      executionId: outcome.executionId, status: "error" as const, code: outcome.code,
      executedAt: outcome.executedAt, ...(outcome.traceId ? { traceId: outcome.traceId } : {}),
      message: "Le calcul de la vue a échoué.",
    } : outcome;
    await repo.recordExecution({
      id: execution.executionId,
      organizationId: actor.organizationId,
      businessViewId: id,
      status: execution.status === "error" ? "error" : execution.status,
      parameters: resolved.value.maskedValues,
      result: execution,
      rowCount: execution.status === "error" ? 0 : execution.rowCount,
      truncated: execution.status === "error" ? false : execution.truncated,
      emptyResult: execution.status === "error" ? false : execution.emptyResult,
      durationMs: 0,
      errorCode: execution.status === "error" ? execution.code : null,
      errorMessage: execution.status === "error" ? execution.message : null,
      traceId: execution.status === "error" ? (execution.traceId ?? null) : null,
      executedAt: execution.executedAt,
    });
    return NextResponse.json({ result: execution, explanation: view.explanation });
  } catch (error) {
    return errorResponse(error);
  }
}
