import type { Pool } from "pg";
import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { type ProgressStage, progressLabels } from "@/domain/project-creation-progress";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

export function historyCursor(value: string | null) {
  if (value === null) return null;
  if (!/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n)
    throw new ValidationError("Position du journal invalide.");
  return value;
}

type Row = {
  id: string;
  stage: string;
  occurred: Date;
  seq: number;
  duration_ms: number;
  tone: string | null;
  attempt: number | null;
  tokens: number | null;
  quality: string | null;
};
export function historyPage(rows: Row[]) {
  const events = rows.slice(0, 100).map((row) => ({
    key: row.id,
    stage: Object.hasOwn(progressLabels, row.stage) ? (row.stage as ProgressStage) : null,
    date: row.occurred.toISOString(),
    step: row.seq,
    elapsed: row.duration_ms,
    warning: row.tone === "warning",
    error: row.tone === "error",
    attempt: row.attempt,
    tokens: row.quality === "measured" || row.quality === "estimated" ? row.tokens : null,
    estimated: row.quality === "estimated",
    unknown: row.quality === "unknown",
  }));
  return { events, before: rows.length > 100 ? rows[99]?.id : null };
}

// The composition survives login renewal. Restrict both tables to the same owner.
// Never stream the exported journal, model outputs, prompts or raw diagnostic text.
export async function readProjectHistory(
  pool: Pool,
  actor: Actor,
  id: string,
  before: string | null,
) {
  assertCan(actor, "links:create");
  assertCan(actor, "project:read");
  assertCan(actor, "project:write");
  const org = organizationOf(actor);
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return null;
  const values = [org, actor.id, id];
  return withTenantTransaction(pool, org, async (client) => {
    const usage = await client.query<{ measured: string; estimated: string; unknown: string }>(
      `
 SELECT COALESCE(sum(u.total_tokens) FILTER (WHERE u.usage_quality='measured' AND u.accounting_state<>'uncertain'),0)::text AS measured,
 COALESCE(sum(u.total_tokens) FILTER (WHERE u.usage_quality='estimated' AND u.accounting_state<>'uncertain'),0)::text AS estimated,
 count(u.session_id) FILTER (WHERE u.usage_quality='unknown' OR u.accounting_state='uncertain')::text AS unknown
 FROM project_creations f LEFT JOIN ai_usage_events u
 ON u.organization_id=f.organization_id AND u.actor_id=f.actor_id AND u.session_id=f.id
 WHERE f.organization_id=$1 AND f.actor_id=$2 AND f.id=$3 GROUP BY f.id`,
      values,
    );
    if (!usage.rows[0]) return null;
    const result = await client.query<Row>(
      `SELECT id,stage,coalesce(occurred_at,created_at) AS occurred,seq,duration_ms,tone,attempt,tokens,quality
 FROM project_creation_journal_events WHERE organization_id=$1 AND actor_id=$2 AND flow_id=$3
 AND ($4::bigint IS NULL OR id<$4::bigint) AND phase<>'read' ORDER BY id DESC LIMIT 101`,
      [...values, historyCursor(before)],
    );
    return { ...historyPage(result.rows), usage: usage.rows[0] };
  });
}
export type ProjectHistory = NonNullable<Awaited<ReturnType<typeof readProjectHistory>>>;
