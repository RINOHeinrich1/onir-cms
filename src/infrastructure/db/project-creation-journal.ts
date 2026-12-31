import type { Pool } from "pg";
import type { ProgressAction, ProgressEvent } from "@/domain/project-creation-progress";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

export type JournalContext = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  flowId: string | null;
}>;

export async function appendJournalEvents(
  pool: Pool,
  context: JournalContext,
  phase: ProgressAction,
  events: readonly ProgressEvent[],
): Promise<void> {
  if (context.flowId === null || events.length === 0) return;
  await withTenantTransaction(pool, context.organizationId, async (client) => {
    for (const event of events) {
      await client.query(
        `INSERT INTO project_creation_journal_events
           (organization_id, flow_id, actor_id, session_id, phase, stage, seq, tone, rule,
            attempt, attempt_limit, duration_ms, tokens, quality, metrics)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)`,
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
        ],
      );
    }
  });
}
