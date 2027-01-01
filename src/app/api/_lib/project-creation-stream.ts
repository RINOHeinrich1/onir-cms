import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { publicRule } from "@/application/use-cases/project-creation/progress";
import type { ProjectCreationPublicState } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import {
  metricLabels,
  type ProgressAction,
  type ProgressEvent,
  type ProgressObserver,
  type ProgressStage,
  progressLabels,
} from "@/domain/project-creation-progress";
import { getPool } from "@/infrastructure/db/pool";
import { appendJournalEvents } from "@/infrastructure/db/project-creation-journal";
import { projectCreationError, projectCreationHeaders } from "./project-creation-http";

export type JournalStreamContext = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
}>;

export type CreationRunMeta = Readonly<{ executionId: string }>;
type Run = (
  observe?: ProgressObserver,
  meta?: CreationRunMeta,
) => Promise<ProjectCreationPublicState>;

function journalEntry(
  entry: ProgressEvent,
  start: number,
  seq: number,
  detail: Parameters<ProgressObserver>[1],
  now: string,
): ProgressEvent {
  const out: ProgressEvent = {
    stage: entry.stage,
    seq,
    elapsedMs: Math.max(0, Date.now() - start),
  };
  if (detail?.tone === "ok" || detail?.tone === "error" || detail?.tone === "warning")
    out.tone = detail.tone;
  for (const key of ["attempt", "limit", "tokens"] as const) {
    const n = detail?.[key];
    if (n !== undefined && Number.isSafeInteger(n) && n >= 0) out[key] = n;
  }
  if (
    detail?.quality === "measured" ||
    detail?.quality === "estimated" ||
    detail?.quality === "unknown"
  )
    out.quality = detail.quality;
  const rule = publicRule([detail?.rule ?? ""]);
  if (rule) out.rule = rule;
  if (
    detail?.attemptId !== undefined &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(detail.attemptId)
  )
    out.attemptId = detail.attemptId;
  if (detail?.metrics) {
    out.metrics = {};
    for (const k of Object.keys(metricLabels) as (keyof typeof metricLabels)[]) {
      const n = detail.metrics[k];
      if (n !== undefined && Number.isSafeInteger(n) && n >= 0) out.metrics[k] = n;
    }
  }
  out.occurredAt = now;
  return out;
}

function collector(start: number) {
  const collected: ProgressEvent[] = [];
  let seq = 0;
  let lastFailure: ProgressStage | undefined;
  const observe: ProgressObserver = (stage, detail = {}) => {
    if (!Object.hasOwn(progressLabels, stage)) return;
    const base: ProgressEvent = { stage, seq: seq + 1, elapsedMs: 0 };
    if (detail.tone === "ok" || detail.tone === "error" || detail.tone === "warning")
      base.tone = detail.tone;
    if (detail.tone === "error") lastFailure = stage;
    const entry = journalEntry(base, start, ++seq, detail, new Date().toISOString());
    collected.push(entry);
  };
  return { collected, observe, getLastFailure: () => lastFailure };
}

export async function creationResponse(
  request: Request,
  action: ProgressAction,
  run: Run,
  journalContext?: JournalStreamContext,
): Promise<NextResponse> {
  const executionId = randomUUID();
  const pathFlowId =
    request.url.match(/\/api\/project-creations\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] ?? null;
  const persist = async (
    flowId: string | null,
    collected: readonly ProgressEvent[],
  ): Promise<boolean> => {
    if (journalContext === undefined || collected.length === 0 || flowId === null) return true;
    try {
      await appendJournalEvents(
        getPool(),
        { ...journalContext, flowId, runId: executionId },
        action,
        collected,
      );
      return true;
    } catch (error) {
      console.error(
        "[project-creation-journal] persist_failed",
        JSON.stringify({
          action,
          executionId,
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      return false;
    }
  };
  if (request.headers.get("accept") !== "text/event-stream") {
    if (journalContext === undefined) {
      try {
        return NextResponse.json(await run(), { headers: projectCreationHeaders });
      } catch (error) {
        return projectCreationError(error);
      }
    }
    const start = Date.now();
    const { collected, observe } = collector(start);
    let flowId = pathFlowId;
    try {
      const state = await run(observe, { executionId });
      flowId = state.flowId;
      const persisted = await persist(flowId, collected);
      if (!persisted) observe("journal", { tone: "warning", rule: "telemetry_write_failed" });
      return NextResponse.json(state, { headers: projectCreationHeaders });
    } catch (error) {
      await persist(flowId, collected);
      return projectCreationError(error);
    }
  }
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    closed = true;
    clearInterval(heartbeat);
  };
  const stream = new ReadableStream<Uint8Array>({
    cancel: stop,
    start(controller) {
      const start = Date.now();
      const state = collector(start);
      const { collected, observe, getLastFailure } = state;
      let resolvedFlowId = pathFlowId;
      const encoder = new TextEncoder();
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          stop();
        }
      };
      const send = (event: string, data: unknown) =>
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const emit: ProgressObserver = (stage, detail = {}) => {
        if (closed || !Object.hasOwn(progressLabels, stage)) return;
        const before = collected.length;
        observe(stage, detail);
        const entry = collected[before];
        if (entry === undefined) return;
        const { occurredAt: _occurredAt, ...publicEntry } = entry;
        send("trace", publicEntry);
      };
      heartbeat = setInterval(() => write(": keep-alive\n\n"), 12000);
      void (async () => {
        try {
          emit(action);
          const result = await run(emit, { executionId });
          resolvedFlowId = result.flowId;
          const stage = result.project
            ? "created"
            : result.plan?.status === "plan_ready"
              ? "ready"
              : result.plan?.status === "choices_required"
                ? "choices"
                : result.composition?.ready === false ||
                    result.status === "failed" ||
                    result.revision?.framing.feasibility === "unsupported"
                  ? "blocked"
                  : "done";
          emit(stage, { tone: stage === "blocked" ? "warning" : "ok" });
          const persisted = await persist(resolvedFlowId, collected);
          if (!persisted) emit("journal", { tone: "warning", rule: "telemetry_write_failed" });
          send("result", { status: 200, body: result });
        } catch (error) {
          const response = projectCreationError(error);
          const body = await response.json();
          if (!getLastFailure())
            emit(response.status === 409 ? "stale" : "failed", { tone: "error" });
          else if (response.status === 502 && !body.code) {
            const last = getLastFailure();
            body.error = `${progressLabels[last as ProgressStage]}.`;
          }
          const persisted = await persist(resolvedFlowId, collected);
          if (!persisted) emit("journal", { tone: "warning", rule: "telemetry_write_failed" });
          send("result", { status: response.status, body });
        } finally {
          if (!closed) {
            stop();
            controller.close();
          }
        }
      })().catch(() => {
        if (!closed) {
          stop();
          controller.error(new Error("Flux interrompu"));
        }
      });
    },
  });
  return new NextResponse(stream, {
    headers: {
      ...projectCreationHeaders,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
