import { NextResponse } from "next/server";
import { withFicheAccess } from "@/application/fiche-access-context";
import {
  type BusinessViewScopeInput,
  loadBusinessViewCatalog,
} from "@/application/use-cases/business-views/catalog-loader";
import { generateBusinessView } from "@/application/use-cases/business-views/generate-business-view";
import { resolveBusinessViewAiClient } from "@/application/use-cases/business-views/resolve-business-view-ai";
import { deriveBusinessViewTitle } from "@/domain/business-views/title";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import {
  findBuildRun,
  saveFailedBuildRun,
} from "@/infrastructure/db/business-views/build-run-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgBusinessViewExecutor } from "@/infrastructure/db/business-views/readonly-executor";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject } from "../../_lib/http";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

function parseScope(value: unknown): BusinessViewScopeInput | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.type !== "projects" && record.type !== "models") return null;
  if (
    !Array.isArray(record.ids) ||
    record.ids.length === 0 ||
    !record.ids.every((id) => typeof id === "string" && id.trim() !== "")
  )
    return null;
  return { type: record.type, ids: [...new Set(record.ids as string[])] };
}

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Organisation requise" }, { status: 400 });
    const body = await readJsonObject(request);
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    const scope = parseScope(body?.scope);
    if (question === "" || scope === null) {
      return NextResponse.json(
        { error: "Question et périmètre sont obligatoires." },
        { status: 400 },
      );
    }
    const pool = getPool();
    const organizationId = actor.organizationId;
    const loaded = await loadBusinessViewCatalog(pool, organizationId, scope);
    const ai = await resolveBusinessViewAiClient(pgAiClientFactory(pool), organizationId);
    if (ai === null)
      return NextResponse.json({ error: "Service IA indisponible." }, { status: 503 });
    const retryOfRunId =
      typeof body?.retryOfRunId === "string" && body.retryOfRunId.trim() !== ""
        ? body.retryOfRunId.trim()
        : null;
    let retryGuidance: { rootCauses: string[]; mustDo: string[]; mustNotDo: string[] } | undefined;
    if (retryOfRunId !== null) {
      const previous = await findBuildRun(pool, organizationId, retryOfRunId);
      if (previous === null || previous.failureAnalysis === null) {
        return NextResponse.json({ error: "Essai précédent introuvable." }, { status: 404 });
      }
      retryGuidance = {
        rootCauses: previous.failureAnalysis.rootCauses.map((entry) => entry.cause),
        mustDo: [...previous.failureAnalysis.mustDoOnRetry],
        mustNotDo: [...previous.failureAnalysis.mustNotDoOnRetry],
      };
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const traceEvents: unknown[] = [];
        const send = (event: string, data: unknown): void => {
          if (closed) return;
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        void (async () => {
          try {
            const maxAttempts =
              typeof body?.maxAttempts === "number" && Number.isInteger(body.maxAttempts)
                ? Math.max(1, Math.min(8, body.maxAttempts))
                : 3;
            const result = await withFicheAccess({ kind: "backoffice", organizationId }, () =>
              generateBusinessView(
                {
                  ai,
                  executor: pgBusinessViewExecutor(pool),
                  onEvent: (event) => {
                    traceEvents.push(event);
                    send("trace", event);
                  },
                },
                {
                  organizationId,
                  question,
                  catalog: loaded.catalog,
                  maxAttempts,
                  ...(retryGuidance === undefined ? {} : { retryGuidance }),
                },
              ),
            );
            if (!result.ok) {
              let runId: string | null = null;
              if (result.failureAnalysis !== undefined) {
                runId = await saveFailedBuildRun(pool, {
                  organizationId,
                  createdBy: actor.id,
                  question,
                  scope,
                  maxAttempts,
                  attempts: result.attemptLogs,
                  failureAnalysis: result.failureAnalysis,
                });
              }
              send("result", {
                kind: "error",
                errors: result.errors,
                attempts: result.attempts,
                trace: result.trace,
                attemptLogs: result.attemptLogs,
                failureAnalysis: result.failureAnalysis,
                retryable: result.retryable,
                ...(runId === null ? {} : { runId }),
              });
              return;
            }
            if (result.kind !== "plan") {
              send("result", {
                kind: result.kind,
                response: result.response,
                attempts: result.attempts,
                trace: result.trace,
              });
              return;
            }
            const repo = pgBusinessViewRepository(pool);
            const title =
              typeof body?.title === "string" && body.title.trim() !== ""
                ? body.title.trim().slice(0, 160)
                : deriveBusinessViewTitle(question);
            const scopeHash = JSON.stringify({ type: scope.type, ids: [...scope.ids].sort() });
            const view = await repo.create({
              organizationId,
              title,
              question,
              scope,
              scopeHash,
              dslVersion: result.plan.dslVersion,
              plan: {
                dslVersion: result.plan.dslVersion,
                kind: "plan" as const,
                plan: result.plan.plan,
                testVariables: result.plan.testVariables,
              },
              testVariables: result.plan.testVariables,
              compiledSql: result.compiled.sql,
              planHash: result.compiled.planHash,
              sqlHash: result.compiled.sqlHash,
              compilerVersion: result.compiled.compilerVersion,
              explanation: result.explanation,
              visualization: result.visualization,
              visualizationSource: result.visualization.source ?? "ai",
              modelVersions: result.compiled.modelVersions,
              status: "active",
              createdBy: actor.id,
            });
            await repo.recordExecution({
              id: result.execution.executionId,
              organizationId,
              businessViewId: view.id,
              status: result.execution.status,
              parameters: result.plan.testVariables,
              result: result.execution,
              rowCount: result.execution.rowCount,
              truncated: result.execution.truncated,
              emptyResult: result.execution.emptyResult,
              durationMs: 0,
              errorCode: null,
              errorMessage: null,
              traceId: null,
              executedAt: result.execution.executedAt,
            });
            send("view.saved", { viewId: view.id });
            send("result", {
              kind: "plan",
              view,
              execution: result.execution,
              explanation: result.explanation,
              visualization: result.visualization,
              attempts: result.attempts,
              trace: result.trace,
              attemptLogs: result.attemptLogs,
            });
          } catch (error) {
            send("result", {
              kind: "error",
              errors: [
                {
                  code: "COMPILATION_FAILED",
                  path: "$",
                  message: error instanceof Error ? error.message : "Erreur interne",
                },
              ],
              trace: traceEvents,
            });
          } finally {
            if (!closed) {
              closed = true;
              controller.close();
            }
          }
        })();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
