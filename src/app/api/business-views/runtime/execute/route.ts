import { NextResponse } from "next/server";
import {
  type BusinessViewScopeInput,
  loadBusinessViewCatalog,
} from "@/application/use-cases/business-views/catalog-loader";
import { executeBusinessViewForRuntime } from "@/application/use-cases/business-views/execute-business-view-for-runtime";
import type { BusinessViewSurface } from "@/domain/business-views/runtime-attachment";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgBusinessViewExecutor } from "@/infrastructure/db/business-views/readonly-executor";
import {
  runtimeCacheEnabled,
  runtimeCacheGet,
  runtimeCacheKey,
  runtimeCacheSet,
} from "@/infrastructure/db/business-views/runtime-cache";
import { getPool } from "@/infrastructure/db/pool";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";
import { errorResponse } from "../../../_lib/errors";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";

function isScope(value: unknown): value is BusinessViewScopeInput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    (r.type === "projects" || r.type === "models") &&
    Array.isArray(r.ids) &&
    r.ids.length > 0 &&
    r.ids.every((id) => typeof id === "string")
  );
}
function isSurface(value: unknown): value is BusinessViewSurface {
  return value === "page" || value === "widget" || value === "chat";
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      body === null ||
      typeof body.attachmentId !== "string" ||
      typeof body.chatLinkId !== "string" ||
      !isSurface(body.surface)
    ) {
      return NextResponse.json({ error: "Requête runtime invalide." }, { status: 400 });
    }
    const pool = getPool();
    const views = pgBusinessViewRepository(pool);
    const attachments = pgBusinessViewAttachmentRepository(pool);
    const attachment = await attachments.findForRuntime(
      actor.organizationId,
      body.attachmentId,
      body.chatLinkId,
      body.surface,
    );
    if (attachment === null)
      return NextResponse.json(
        { error: "Attachement introuvable ou désactivé.", code: "ATTACHMENT_NOT_FOUND" },
        { status: 404 },
      );
    const view = await views.findById(actor.organizationId, attachment.businessViewId);
    if (view === null)
      return NextResponse.json(
        { error: "Vue métier introuvable.", code: "VIEW_NOT_FOUND" },
        { status: 404 },
      );
    if (!isScope(view.scope))
      return NextResponse.json({ error: "Périmètre invalide." }, { status: 400 });
    const loaded = await loadBusinessViewCatalog(pool, actor.organizationId, view.scope);
    const runtimeParameters =
      body.parameters !== null &&
      typeof body.parameters === "object" &&
      !Array.isArray(body.parameters)
        ? (body.parameters as Record<string, unknown>)
        : {};
    const systemCandidates: Record<string, unknown> = {
      organizationId: actor.organizationId,
      now: new Date().toISOString(),
      today: new Date().toISOString().slice(0, 10),
    };
    const actorCandidates: Record<string, unknown> = { actorId: actor.id };
    const definitions =
      view.plan !== null && typeof view.plan === "object" && !Array.isArray(view.plan)
        ? (((view.plan as Record<string, unknown>).plan ?? view.plan) as Record<string, unknown>)
        : {};
    const defs = Array.isArray(definitions.parameters)
      ? (definitions.parameters as { name: string; allowedSources?: string[] }[])
      : [];
    const system: Record<string, unknown> = {};
    const actorValues: Record<string, unknown> = {};
    for (const d of defs) {
      const allowed = d.allowedSources ?? ["runtime"];
      if (allowed.includes("system") && Object.hasOwn(systemCandidates, d.name))
        system[d.name] = systemCandidates[d.name];
      if (allowed.includes("actor") && Object.hasOwn(actorCandidates, d.name))
        actorValues[d.name] = actorCandidates[d.name];
    }
    const cacheKey = runtimeCacheKey({
      organizationId: actor.organizationId,
      attachmentId: attachment.id,
      surface: body.surface,
      contractHash: attachment.validatedContractHash,
      parameters: runtimeParameters,
    });
    if (runtimeCacheEnabled()) {
      const cached = runtimeCacheGet<unknown>(cacheKey);
      if (cached !== null) return NextResponse.json({ result: cached, cached: true });
    }
    const started = performance.now();
    const result = await executeBusinessViewForRuntime(
      { attachments, views, executor: pgBusinessViewExecutor(pool) },
      {
        organizationId: actor.organizationId,
        attachmentId: attachment.id,
        chatLinkId: attachment.chatLinkId,
        surface: body.surface,
        catalog: loaded.catalog,
        sources: { system, actor: actorValues, runtime: runtimeParameters },
        ...(typeof body.maxRows === "number" ? { maxRows: body.maxRows } : {}),
      },
    );
    const durationMs = Math.round(performance.now() - started);
    if (!result.ok) {
      await tenantQuery(
        pool,
        actor.organizationId,
        `INSERT INTO runtime_business_view_audits (organization_id, attachment_id, business_view_id, chat_link_id, surface, contract_version, contract_hash, event_type, error_code, parameters_masked, duration_ms, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'denied',$8,$9::jsonb,$10,$11)`,
        [
          actor.organizationId,
          attachment.id,
          attachment.businessViewId,
          attachment.chatLinkId,
          body.surface,
          view.parameterContractVersion ?? 1,
          view.parameterContractHash ?? null,
          result.error.code,
          JSON.stringify(runtimeParameters),
          durationMs,
          actor.id,
        ],
      ).catch(() => undefined);
      return NextResponse.json(
        {
          error: result.error.message,
          code: result.error.code,
          errors: result.error.parameterErrors ?? [],
        },
        {
          status:
            result.error.code === "ATTACHMENT_SURFACE_FORBIDDEN"
              ? 403
              : result.error.code === "INVALID_PARAMETERS"
                ? 422
                : result.error.code.includes("VALIDATION") ||
                    result.error.code === "CONTRACT_INCOMPATIBLE"
                  ? 409
                  : 404,
        },
      );
    }
    await tenantQuery(
      pool,
      actor.organizationId,
      `INSERT INTO runtime_business_view_audits (organization_id, attachment_id, business_view_id, chat_link_id, surface, contract_version, contract_hash, event_type, parameters_masked, row_count, truncated, duration_ms, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'executed',$8::jsonb,$9,$10,$11,$12)`,
      [
        actor.organizationId,
        attachment.id,
        attachment.businessViewId,
        attachment.chatLinkId,
        body.surface,
        result.value.contractVersion,
        result.value.contractHash,
        JSON.stringify(result.value.resolvedParameters),
        result.value.rowCount,
        result.value.truncated,
        durationMs,
        actor.id,
      ],
    ).catch(() => undefined);
    runtimeCacheSet(cacheKey, result.value, attachment.cacheTtlSeconds);
    return NextResponse.json({ result: result.value });
  } catch (error) {
    return errorResponse(error);
  }
}
