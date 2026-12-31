import type { Pool } from "pg";
import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

export async function readProjectCreationJournal(
  pool: Pool,
  actor: Actor,
  flowId: string,
): Promise<Record<string, unknown> | null> {
  assertCan(actor, "links:create");
  assertCan(actor, "project:read");
  assertCan(actor, "project:write");
  const org = organizationOf(actor);
  return withTenantTransaction(pool, org, async (client) => {
    const flow = await client.query<Record<string, unknown>>(
      `SELECT to_jsonb(f) AS flow FROM project_creations f
        WHERE f.organization_id=$1 AND f.actor_id=$2 AND f.id=$3`,
      [org, actor.id, flowId],
    );
    if (flow.rows[0] === undefined) return null;
    const rawFlow = flow.rows[0].flow as Record<string, unknown>;
    const flowOut: Record<string, unknown> = { ...rawFlow };
    delete flowOut.state_token;
    delete flowOut.commit_idempotency_key;
    delete flowOut.idempotency_key;
    const [revisions, framings, generations, repairRuns, aiUsage, events, plan] = await Promise.all(
      [
        client.query(
          `SELECT to_jsonb(r) AS row FROM project_creation_revisions r
            WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.session_id=$3
            ORDER BY r.revision_number`,
          [org, actor.id, flowId],
        ),
        client.query(
          `SELECT to_jsonb(r) AS row FROM project_brief_framings r
            WHERE r.organization_id=$1 AND r.session_id=$2 ORDER BY r.created_at`,
          [org, flowId],
        ),
        client.query(
          `SELECT to_jsonb(r) AS row FROM project_spec_generations r
            WHERE r.organization_id=$1 AND r.session_id=$2 ORDER BY r.created_at`,
          [org, flowId],
        ),
        client.query(
          `SELECT to_jsonb(r) AS row FROM project_ai_repair_runs r
            WHERE r.organization_id=$1 AND r.session_id=$2 ORDER BY r.updated_at`,
          [org, flowId],
        ),
        client.query(
          `SELECT attempt_id, phase, provider_label, model, prompt_tokens, completion_tokens,
                  total_tokens, usage_quality, accounting_state, created_at
             FROM ai_usage_events
            WHERE organization_id=$1 AND session_id=$2 ORDER BY created_at`,
          [org, flowId],
        ),
        client.query(
          `SELECT phase, stage, seq, tone, rule, attempt, attempt_limit, duration_ms, tokens,
                  quality, metrics, created_at
             FROM project_creation_journal_events
            WHERE organization_id=$1 AND flow_id=$2 AND actor_id=$3 AND session_id=$4
            ORDER BY id`,
          [org, flowId, actor.id, rawFlow.auth_session_id],
        ),
        client.query(
          `SELECT plan_hash, plan_basis_hash, choices, status, error_code, project_id, updated_at
             FROM project_creations WHERE organization_id=$1 AND id=$2`,
          [org, flowId],
        ),
      ],
    );
    const projectId = typeof rawFlow.project_id === "string" ? rawFlow.project_id : null;
    const project =
      projectId === null
        ? []
        : (
            await client.query(
              `SELECT id, label, actif, updated_at FROM chat_links
                WHERE organization_id=$1 AND id=$2`,
              [org, projectId],
            )
          ).rows;
    const out: Record<string, unknown> = {
      journalVersion: 1,
      exportedAt: new Date().toISOString(),
      flow: flowOut,
      revisions: revisions.rows.map((r) => r.row),
      framings: framings.rows.map((r) => r.row),
      generations: generations.rows.map((r) => r.row),
      repairRuns: repairRuns.rows.map((r) => r.row),
      aiUsageEvents: aiUsage.rows,
      plan: plan.rows[0] ?? null,
      project: project[0] ?? null,
      events: events.rows,
      eventsIncomplete: events.rows.length === 0,
      truncated: false,
      omittedSections: [] as string[],
    };
    if (Buffer.byteLength(JSON.stringify(out), "utf8") > 2_000_000) {
      out.truncated = true;
      out.omittedSections = ["events"];
      out.events = [];
      if (Buffer.byteLength(JSON.stringify(out), "utf8") > 2_000_000) {
        out.omittedSections = ["events", "generations"];
        out.generations = [];
      }
    }
    return out;
  });
}
