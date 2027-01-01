import type { Pool } from "pg";
import type { ProgressAction, ProgressEvent } from "@/domain/project-creation-progress";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

export type JournalContext = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  flowId: string | null;
  runId?: string | null;
}>;

export async function appendJournalEvents(
  pool: Pool,
  context: JournalContext,
  phase: ProgressAction,
  events: readonly ProgressEvent[],
): Promise<void> {
  if (context.flowId === null || events.length === 0) return;
  const runId = context.runId ?? null;
  await withTenantTransaction(pool, context.organizationId, async (client) => {
    for (const event of events) {
      const attemptId =
        event.attemptId !== undefined &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.attemptId)
          ? event.attemptId
          : null;
      const run =
        runId !== null &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId)
          ? runId
          : null;
      await client.query(
        `INSERT INTO project_creation_journal_events
           (organization_id, flow_id, actor_id, session_id, phase, stage, seq, tone, rule,
            attempt, attempt_limit, duration_ms, tokens, quality, metrics,
            run_id, attempt_id, occurred_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18)
         ON CONFLICT (organization_id, flow_id, run_id, seq) DO NOTHING`,
        [
          context.organizationId,
          context.flowId,
          context.actorId,
          context.sessionId,
          phase,
          event.stage,
          event.seq,
          event.tone ?? null,
          event.rule ?? null,
          event.attempt ?? null,
          event.limit ?? null,
          Math.trunc(event.elapsedMs),
          event.tokens ?? null,
          event.quality ?? null,
          event.metrics === undefined ? null : JSON.stringify(event.metrics),
          run,
          attemptId,
          event.occurredAt ?? new Date().toISOString(),
        ],
      );
    }
  });
}
