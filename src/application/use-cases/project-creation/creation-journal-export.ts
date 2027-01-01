import type { Pool } from "pg";
import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

const MAX_EVENTS = 500;
const MAX_EXPORT_BYTES = 2_000_000;
const FLOW_FIELDS = [
  "id",
  "organization_id",
  "actor_id",
  "status",
  "request",
  "use_existing_resources",
  "revision_id",
  "revision_number",
  "revision_digest",
  "generation_hash",
  "rendering",
  "selected_template",
  "plan_basis_hash",
  "plan_hash",
  "choices",
  "project_id",
  "error_code",
  "created_at",
  "updated_at",
] as const;
const REVISION_FIELDS = [
  "id",
  "organization_id",
  "actor_id",
  "revision_number",
  "status",
  "parent_revision_id",
  "framing_request_hash",
  "request",
  "brief",
  "framing",
  "provenance",
  "canonical_digest",
  "deferred_accepted",
  "created_at",
  "confirmed_at",
] as const;
const FRAMING_FIELDS = [
  "id",
  "organization_id",
  "actor_id",
  "session_id",
  "request",
  "brief",
  "framing",
  "feasibility",
  "canonical_digest",
  "state",
  "repair_round",
  "created_at",
  "updated_at",
] as const;
const DENY_KEYS = new Set([
  "state_token",
  "commit_idempotency_key",
  "idempotency_key",
  "auth_session_id",
  "token_hash",
  "token",
  "secret",
  "secrets",
  "password",
  "api_key",
  "apiKey",
  "systemPrompt",
  "system_prompt",
  "instructions",
  "prompt",
  "previousDraft",
  "outputExcerpt",
  "output_excerpt",
  "rawOutput",
  "content",
  "candidate",
  "working_state",
  "workingState",
  "attempt_logs",
  "failure_analysis",
  "result",
  "previous_result",
]);
const SECRET_VALUE = /(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{12,})/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pick(value: Record<string, unknown>, allowed: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(
    allowed.filter((field) => Object.hasOwn(value, field)).map((field) => [field, value[field]]),
  );
}

/** Expurge récursivement les anciens formats imbriqués (clés sensibles,
 * extraits bruts de messages IA, secrets manifestes). */
function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 14) return undefined;
  if (typeof value === "string")
    return SECRET_VALUE.test(value) ? "[redacted]" : value.slice(0, 8_000);
  if (Array.isArray(value)) return value.slice(0, 500).map((entry) => sanitize(entry, depth + 1));
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === "guided" || DENY_KEYS.has(key)) continue;
    if (/session|token|secret|password/i.test(key) && key !== "session_id") continue;
    const clean = sanitize(child, depth + 1);
    if (clean !== undefined) output[key] = clean;
  }
  return output;
}

function safeAttemptLogs(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 16).map((entry) => {
    if (!isRecord(entry)) return {};
    return sanitize({
      attempt: entry.attempt,
      stage: entry.stage,
      errors: entry.errors,
      diagnostic: entry.diagnostic,
      durationMs: entry.durationMs,
      tokens: entry.tokens,
      outputHash: entry.outputHash,
    });
  });
}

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
    const flow = await client.query<{ flow: Record<string, unknown> }>(
      `SELECT to_jsonb(f) AS flow FROM project_creations f
        WHERE f.organization_id=$1 AND f.actor_id=$2 AND f.id=$3`,
      [org, actor.id, flowId],
    );
    if (flow.rows[0] === undefined) return null;
    const rawFlow = flow.rows[0].flow;
    const flowOut = sanitize(pick(rawFlow, FLOW_FIELDS)) as Record<string, unknown>;
    const [revisions, framings, generations, repairRuns, aiUsage, events, plan] = await Promise.all(
      [
        client.query<{ row: Record<string, unknown> }>(
          `SELECT to_jsonb(r) AS row FROM project_creation_revisions r
          WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.session_id=$3
          ORDER BY r.revision_number`,
          [org, actor.id, flowId],
        ),
        client.query<{ row: Record<string, unknown> }>(
          `SELECT to_jsonb(r) AS row FROM project_brief_framings r
          WHERE r.organization_id=$1 AND r.session_id=$2 ORDER BY r.created_at`,
          [org, flowId],
        ),
        client.query<Record<string, unknown>>(
          `SELECT organization_id, actor_id, session_id, generation_hash, framing_request_hash,
                state, failure_code, attempts_used, repair_round, attempt_turn, attempt_ids,
                created_at, last_activity_at,
                result->>'status' AS result_status,
                (result->>'specValid') AS result_spec_valid,
                (working_state IS NOT NULL) AS has_working_state,
                (previous_result IS NOT NULL) AS has_previous_result
           FROM project_spec_generations
          WHERE organization_id=$1 AND session_id=$2 ORDER BY created_at`,
          [org, flowId],
        ),
        client.query<{
          phase: string;
          repair_round: number;
          state: string;
          failure_code: string | null;
          attempts_used: number;
          attempt_ids: string[];
          execution_id: string | null;
          attempt_turn: number;
          started_at: string | null;
          finished_at: string | null;
          updated_at: string;
          selection: unknown;
          revision: unknown;
          failure_analysis: unknown;
          attempt_logs: unknown;
        }>(
          `SELECT phase, repair_round, state, failure_code, attempts_used, attempt_ids,
                execution_id, attempt_turn, started_at, finished_at, updated_at,
                selection, revision, failure_analysis, attempt_logs
           FROM project_ai_repair_runs
          WHERE organization_id=$1 AND session_id=$2 ORDER BY repair_round, updated_at`,
          [org, flowId],
        ),
        client.query<Record<string, unknown>>(
          `SELECT attempt_id, phase, provider_label, model, prompt_tokens, completion_tokens,
                total_tokens, usage_quality, accounting_state, created_at
           FROM ai_usage_events
          WHERE organization_id=$1 AND session_id=$2 ORDER BY created_at`,
          [org, flowId],
        ),
        client.query<Record<string, unknown>>(
          `SELECT phase, stage, seq, tone, rule, attempt, attempt_limit, duration_ms, tokens,
                quality, metrics, created_at, run_id, attempt_id, occurred_at
           FROM project_creation_journal_events
          WHERE organization_id=$1 AND flow_id=$2 AND actor_id=$3 AND session_id=$4
          ORDER BY id LIMIT ${MAX_EVENTS + 1}`,
          [org, flowId, actor.id, rawFlow.auth_session_id],
        ),
        client.query<Record<string, unknown>>(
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

    const usageRows = aiUsage.rows;
    const repairRows = repairRuns.rows;
    const specUsage = usageRows.filter((row) => row.phase === "project_creation.spec");
    const specRuns = repairRows.filter((row) => row.phase === "spec");
    const detailedCompositionDiagnostics = specRuns.filter(
      (row) =>
        row.failure_analysis !== null ||
        (Array.isArray(row.attempt_logs) && row.attempt_logs.length > 0),
    ).length;
    const byPhase = new Map<
      string,
      { phase: string; calls: number; tokens: number; measured: number; unknown: number }
    >();
    for (const row of usageRows) {
      const phase = String(row.phase ?? "unknown");
      const entry =
        byPhase.get(phase) ??
        ({ phase, calls: 0, tokens: 0, measured: 0, unknown: 0 } as const as {
          phase: string;
          calls: number;
          tokens: number;
          measured: number;
          unknown: number;
        });
      entry.calls += 1;
      const tokens = Number(row.total_tokens ?? 0);
      entry.tokens += Number.isFinite(tokens) ? tokens : 0;
      if (row.usage_quality === "measured" || row.usage_quality === "estimated")
        entry.measured += 1;
      if (row.usage_quality === "unknown") entry.unknown += 1;
      byPhase.set(phase, entry);
    }
    const lastRound = specRuns.reduce((max, row) => Math.max(max, row.repair_round ?? 0), -1);
    const lastRoundAttempts = new Set<string>();
    for (const row of specRuns) {
      if (row.repair_round !== lastRound) continue;
      for (const id of row.attempt_ids ?? []) lastRoundAttempts.add(id);
    }
    const correlatedAttemptIds = new Set<string>();
    for (const row of specRuns)
      for (const id of row.attempt_ids ?? []) correlatedAttemptIds.add(id);
    const lastTurnTokens =
      lastRound >= 0 && lastRoundAttempts.size > 0
        ? specUsage
            .filter((row) => lastRoundAttempts.has(String(row.attempt_id)))
            .reduce((sum, row) => sum + Number(row.total_tokens ?? 0), 0)
        : null;
    const usageWithoutDiagnostic = specUsage.filter(
      (row) => !correlatedAttemptIds.has(String(row.attempt_id)),
    ).length;
    const totalTokens = usageRows.reduce((sum, row) => sum + Number(row.total_tokens ?? 0), 0);
    const compositionTokens = specUsage.reduce(
      (sum, row) => sum + Number(row.total_tokens ?? 0),
      0,
    );

    const safeRepairRuns = repairRows.map((row) => ({
      phase: row.phase,
      dedup_key: undefined,
      repair_round: row.repair_round,
      attempt_turn: row.attempt_turn,
      state: row.state,
      failure_code: row.failure_code,
      attempts_used: row.attempts_used,
      attempt_ids: row.attempt_ids,
      execution_id: row.execution_id,
      started_at: row.started_at,
      finished_at: row.finished_at,
      updated_at: row.updated_at,
      selection: sanitize(row.selection),
      revision: sanitize(row.revision),
      failure_analysis: sanitize(row.failure_analysis),
      attempt_logs: safeAttemptLogs(row.attempt_logs),
    }));
    // dedup_key est une empreinte interne : ne pas l'exposer inutilement.
    for (const row of safeRepairRuns) delete (row as Record<string, unknown>).dedup_key;

    const eventRows = events.rows.slice(0, MAX_EVENTS);
    const eventsTruncated = events.rows.length > MAX_EVENTS;
    const out: Record<string, unknown> = {
      journalVersion: 2,
      exportedAt: new Date().toISOString(),
      flow: flowOut,
      revisions: revisions.rows.map((row) => sanitize(pick(row.row, REVISION_FIELDS))),
      framings: framings.rows.map((row) => sanitize(pick(row.row, FRAMING_FIELDS))),
      generations: generations.rows,
      repairRuns: safeRepairRuns,
      aiUsageEvents: usageRows,
      plan: plan.rows[0] ?? null,
      project: project[0] ?? null,
      events: eventRows,
      eventsIncomplete: eventsTruncated || eventRows.length === 0,
      diagnostics: {
        flowStatus: flowOut.status ?? null,
        planExists:
          plan.rows[0] !== null && plan.rows[0] !== undefined && plan.rows[0].plan_hash !== null,
        usage: {
          totalTokens,
          compositionTokens,
          byPhase: [...byPhase.values()],
        },
        composition: {
          calls: specUsage.length,
          tokens: compositionTokens,
          detailedDiagnostics: detailedCompositionDiagnostics,
          withoutDetailedDiagnostic: Math.max(specUsage.length - detailedCompositionDiagnostics, 0),
          usageWithoutDiagnostic,
          lastTurn: lastRound >= 0 ? lastRound : null,
          lastTurnTokens,
          lastTurnAttempts: lastRoundAttempts.size,
        },
        correlation: {
          unknownUsageAttempts: usageRows.filter((row) => row.usage_quality === "unknown").length,
          missingTraceRuns: specRuns.filter(
            (row) => row.started_at === null && row.state === "running",
          ).length,
          attemptsWithoutSend: repairRows.filter((row) => row.attempts_used === 0).length,
          startsWithoutEnd: repairRows.filter(
            (row) => row.started_at !== null && row.finished_at === null,
          ).length,
          historicalFormat: repairRows.some((row) => (row.attempt_ids ?? []).length === 0)
            ? true
            : generations.rows.some((row) => row.last_activity_at === undefined),
          lastTurnCorrelation: lastTurnTokens === null ? "unknown" : "correlated",
        },
      },
      truncated: false,
      omittedSections: [] as string[],
    };
    if (Buffer.byteLength(JSON.stringify(out), "utf8") > MAX_EXPORT_BYTES) {
      out.truncated = true;
      out.omittedSections = ["events"];
      out.events = [];
      out.eventsIncomplete = true;
      if (Buffer.byteLength(JSON.stringify(out), "utf8") > MAX_EXPORT_BYTES) {
        (out.omittedSections as string[]).push("generations", "repairRuns");
        out.generations = [];
        out.repairRuns = [];
      }
    }
    return out;
  });
}
