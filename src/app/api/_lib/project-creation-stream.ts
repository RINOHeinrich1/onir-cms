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

type Run = (observe?: ProgressObserver) => Promise<ProjectCreationPublicState>;

// Authentication, origin checks and body limits have already run. Stream only
// to this request. A disconnect must not change the business transaction.
export async function creationResponse(
  request: Request,
  action: ProgressAction,
  run: Run,
  journalContext?: JournalStreamContext,
): Promise<NextResponse> {
  if (request.headers.get("accept") !== "text/event-stream") {
    try {
      return NextResponse.json(await run(), { headers: projectCreationHeaders });
    } catch (error) {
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
      const collected: ProgressEvent[] = [];
      const pathFlowId =
        request.url.match(/\/api\/project-creations\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] ?? null;
      let resolvedFlowId = pathFlowId;
      const persist = async () => {
        if (journalContext === undefined || collected.length === 0) return;
        const flowId = resolvedFlowId;
        if (flowId === null) return;
        await appendJournalEvents(
          getPool(),
          { ...journalContext, flowId },
          action,
          collected,
        ).catch(() => undefined);
      };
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
      let seq = 0;
      let lastFailure: ProgressStage | undefined;
      const observe: ProgressObserver = (stage, detail = {}) => {
        if (closed || !Object.hasOwn(progressLabels, stage)) return;
        const entry: ProgressEvent = {
          stage,
          seq: ++seq,
          elapsedMs: Math.max(0, Date.now() - start),
        };
        if (detail.tone === "ok" || detail.tone === "error" || detail.tone === "warning")
          entry.tone = detail.tone;
        if (entry.tone === "error") lastFailure = stage;
        for (const key of ["attempt", "limit", "tokens"] as const) {
          const n = detail[key];
          if (n !== undefined && Number.isSafeInteger(n) && n >= 0) entry[key] = n;
        }
        if (
          detail.quality === "measured" ||
          detail.quality === "estimated" ||
          detail.quality === "unknown"
        )
          entry.quality = detail.quality;
        const rule = publicRule([detail.rule ?? ""]);
        if (rule) entry.rule = rule;
        if (detail.metrics) {
          entry.metrics = {};
          for (const k of Object.keys(metricLabels) as (keyof typeof metricLabels)[]) {
            const n = detail.metrics[k];
            if (n !== undefined && Number.isSafeInteger(n) && n >= 0) entry.metrics[k] = n;
          }
        }
        collected.push(entry);
        send("trace", entry);
      };
      heartbeat = setInterval(() => write(": keep-alive\n\n"), 12000);
      void (async () => {
        try {
          observe(action);
          const state = await run(observe);
          resolvedFlowId = state.flowId;
          const stage = state.project
            ? "created"
            : state.plan?.status === "plan_ready"
              ? "ready"
              : state.plan?.status === "choices_required"
                ? "choices"
                : state.composition?.ready === false ||
                    state.status === "failed" ||
                    state.revision?.framing.feasibility === "unsupported"
                  ? "blocked"
                  : "done";
          observe(stage, { tone: stage === "blocked" ? "warning" : "ok" });
          await persist();
          send("result", { status: 200, body: state });
        } catch (error) {
          const response = projectCreationError(error);
          const body = await response.json();
          if (!lastFailure)
            observe(response.status === 409 ? "stale" : "failed", { tone: "error" });
          if (lastFailure && response.status === 502 && !body.code) {
            body.error = `${progressLabels[lastFailure]}.`;
          }
          await persist();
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
