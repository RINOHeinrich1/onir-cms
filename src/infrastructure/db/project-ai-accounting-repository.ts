import type { Pool, PoolClient } from "pg";
import { ConflictError } from "@/application/errors";
import type {
  BeginProjectAiAttemptInput,
  BeginProjectAiAttemptResult,
  ProjectAiAccountingRepository,
} from "@/application/ports/project-ai-accounting-repository";
import {
  normalizeProjectAiUsage,
  type ProjectAiAccountingState,
  type ProjectAiAttemptSummary,
  type ProjectAiUsage,
  type ProjectAiUsageQuality,
  sanitizeProjectAiAccountingReason,
} from "@/domain/project-ai-execution";
import {
  applyOrganizationAiUsageDelta,
  resetExpiredOrganizationAiBudget,
} from "./organization-ai-quota-repository";

type AttemptRow = {
  id: string;
  attempt_id: string;
  attempt_number: number;
  organization_id: string;
  actor_id: string;
  session_id: string;
  phase: string;
  provider_id: string | null;
  provider_label: string;
  model: string;
  cluster_id: string | null;
  prompt_tokens: string;
  completion_tokens: string;
  total_tokens: string;
  usage_quality: string;
  accounting_state: string;
  accounting_reason: string | null;
  accounting_period_started_at: Date | null;
  created_at: Date;
  finalized_at: Date | null;
  reconciled_at: Date | null;
};

const ATTEMPT_COLUMNS = `id, attempt_id, attempt_number, organization_id, actor_id, session_id,
  phase, provider_id, provider_label, model, cluster_id,
  prompt_tokens::text AS prompt_tokens, completion_tokens::text AS completion_tokens,
  total_tokens::text AS total_tokens, usage_quality, accounting_state, accounting_reason,
  accounting_period_started_at, created_at, finalized_at, reconciled_at`;

function quality(value: string): ProjectAiUsageQuality {
  return value === "measured" || value === "estimated" ? value : "unknown";
}

function accountingState(value: string): ProjectAiAccountingState {
  return value === "reconciled" || value === "recorded" ? value : "uncertain";
}

function summaryFromRow(row: AttemptRow): ProjectAiAttemptSummary {
  return {
    attemptId: row.attempt_id,
    attemptNumber: row.attempt_number,
    organizationId: row.organization_id,
    actorId: row.actor_id,
    sessionId: row.session_id,
    phase: row.phase,
    providerId: row.provider_id,
    providerLabel: row.provider_label,
    model: row.model,
    clusterId: row.cluster_id,
    usage: {
      promptTokens: Number(row.prompt_tokens),
      completionTokens: Number(row.completion_tokens),
      totalTokens: Number(row.total_tokens),
      quality: quality(row.usage_quality),
    },
    accountingState: accountingState(row.accounting_state),
    accountingReason: row.accounting_reason,
    accountingPeriodStartedAt: row.accounting_period_started_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    finalizedAt: row.finalized_at?.toISOString() ?? null,
    reconciledAt: row.reconciled_at?.toISOString() ?? null,
  };
}

function assertAttemptContextMatches(row: AttemptRow, input: BeginProjectAiAttemptInput): void {
  if (
    row.organization_id !== input.organizationId ||
    row.actor_id !== input.actorId ||
    row.session_id !== input.sessionId ||
    row.phase !== input.phase ||
    row.provider_id !== input.providerId ||
    row.model !== input.model ||
    row.cluster_id !== input.clusterId
  )
    throw new ConflictError("Clé de tentative IA réutilisée dans un autre contexte");
}

async function attemptRow(
  client: PoolClient,
  organizationId: string,
  attemptId: string,
  lock = false,
): Promise<AttemptRow | null> {
  const result = await client.query<AttemptRow>(
    `SELECT ${ATTEMPT_COLUMNS}
       FROM ai_usage_events
      WHERE organization_id = $1 AND attempt_id = $2
      ${lock ? "FOR UPDATE" : ""}`,
    [organizationId, attemptId],
  );
  return result.rows[0] ?? null;
}

/** Applique un delta uniquement si la période comptable de la tentative est
 * encore la période courante du budget. Après reset manuel ou renouvellement
 * automatique, la ligne journal est corrigée mais les nouveaux compteurs
 * (budget + allocations) ne sont jamais touchés. */
async function applyAttemptDeltaForPeriod(
  client: PoolClient,
  row: AttemptRow,
  delta: number,
): Promise<void> {
  if (delta === 0) return;
  await resetExpiredOrganizationAiBudget(client, row.organization_id);
  const periodMatch = await client.query<{ same: boolean }>(
    `SELECT (b.token_period_started_at IS NOT DISTINCT FROM e.accounting_period_started_at) AS same
       FROM organization_ai_budgets b
       JOIN ai_usage_events e
         ON e.organization_id = b.organization_id AND e.attempt_id = $2
      WHERE b.organization_id = $1
      FOR UPDATE OF b`,
    [row.organization_id, row.attempt_id],
  );
  if (periodMatch.rows[0]?.same !== true) return;
  await applyOrganizationAiUsageDelta(client, {
    organizationId: row.organization_id,
    providerId: row.provider_id,
    model: row.model,
    clusterId: row.cluster_id,
    deltaTokens: delta,
  });
}

function sameSettledUsage(row: AttemptRow, usage: ProjectAiUsage): boolean {
  return (
    quality(row.usage_quality) === usage.quality &&
    Number(row.prompt_tokens) === usage.promptTokens &&
    Number(row.completion_tokens) === usage.completionTokens &&
    Number(row.total_tokens) === usage.totalTokens
  );
}

/**
 * Adapter PostgreSQL du journal de tentatives IA (ADR-0198 §6). Une seule
 * ligne ai_usage_events par tentative (attempt_id unique), mise à jour dans la
 * même transaction que budget et allocations natifs. Aucun second registre.
 */
export function pgProjectAiAccountingRepository(pool: Pool): ProjectAiAccountingRepository {
  const withTx = async <T>(run: (client: PoolClient) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };

  return {
    async beginAttempt(input: BeginProjectAiAttemptInput): Promise<BeginProjectAiAttemptResult> {
      return withTx(async (client) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('onir_project_ai_attempt'), hashtext($1))",
          [`${input.organizationId}:${input.sessionId}`],
        );
        const existing = await attemptRow(client, input.organizationId, input.attemptId);
        if (existing !== null) {
          assertAttemptContextMatches(existing, input);
          return { kind: "existing", attempt: summaryFromRow(existing) };
        }
        const foreign = await client.query(
          "SELECT 1 FROM ai_usage_events WHERE attempt_id = $1 LIMIT 1",
          [input.attemptId],
        );
        if (foreign.rowCount !== 0)
          throw new ConflictError("Identifiant de tentative IA déjà utilisé");
        await resetExpiredOrganizationAiBudget(client, input.organizationId);
        const budgetPeriod = await client.query<{ token_period_started_at: Date }>(
          "SELECT token_period_started_at FROM organization_ai_budgets WHERE organization_id = $1",
          [input.organizationId],
        );
        const accountingPeriodStartedAt = budgetPeriod.rows[0]?.token_period_started_at ?? null;

        const sessionStats = await client.query<{ attempts: number; tokens: string }>(
          `SELECT count(*)::int AS attempts, COALESCE(sum(total_tokens), 0)::text AS tokens
             FROM ai_usage_events
            WHERE organization_id = $1 AND session_id = $2 AND attempt_id IS NOT NULL`,
          [input.organizationId, input.sessionId],
        );
        const phaseStats = await client.query<{ attempts: number; tokens: string }>(
          `SELECT count(*)::int AS attempts, COALESCE(sum(total_tokens), 0)::text AS tokens
             FROM ai_usage_events
            WHERE organization_id = $1 AND session_id = $2 AND phase = $3
              AND attempt_id IS NOT NULL`,
          [input.organizationId, input.sessionId, input.phase],
        );
        const sessionAttempts = sessionStats.rows[0]?.attempts ?? 0;
        const phaseAttempts = phaseStats.rows[0]?.attempts ?? 0;
        if (input.maxAttemptsPerSession !== null && sessionAttempts >= input.maxAttemptsPerSession)
          return { kind: "limit_exceeded", scope: "session", reason: "attempts" };
        if (input.maxAttemptsPerPhase !== null && phaseAttempts >= input.maxAttemptsPerPhase)
          return { kind: "limit_exceeded", scope: "phase", reason: "attempts" };
        const sessionTokens = BigInt(sessionStats.rows[0]?.tokens ?? "0");
        const phaseTokens = BigInt(phaseStats.rows[0]?.tokens ?? "0");
        let maxOutputTokens = Math.min(input.maxOutputTokens, input.requestedMaxTokens);
        if (maxOutputTokens < 1)
          return { kind: "limit_exceeded", scope: "phase", reason: "tokens" };
        if (input.maxSessionTokens !== null) {
          const remaining = BigInt(input.maxSessionTokens) - sessionTokens;
          if (remaining <= 0n)
            return { kind: "limit_exceeded", scope: "session", reason: "tokens" };
          if (remaining < BigInt(maxOutputTokens)) maxOutputTokens = Number(remaining);
        }
        if (input.maxPhaseTokens !== null) {
          const remaining = BigInt(input.maxPhaseTokens) - phaseTokens;
          if (remaining <= 0n) return { kind: "limit_exceeded", scope: "phase", reason: "tokens" };
          if (remaining < BigInt(maxOutputTokens)) maxOutputTokens = Number(remaining);
        }
        if (maxOutputTokens < 1)
          return { kind: "limit_exceeded", scope: "phase", reason: "tokens" };

        const sequence = await client.query<{ next: number }>(
          `SELECT COALESCE(max(attempt_number), 0)::int + 1 AS next
             FROM ai_usage_events
            WHERE organization_id = $1 AND session_id = $2 AND phase = $3
              AND attempt_id IS NOT NULL`,
          [input.organizationId, input.sessionId, input.phase],
        );
        const attemptNumber = sequence.rows[0]?.next ?? 1;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO ai_usage_events
             (organization_id, provider_id, provider_label, model, cluster_id, usage,
              link_id, conversation_id, user_id, prompt_tokens, completion_tokens, total_tokens,
              source, attempt_id, attempt_number, actor_id, session_id, phase,
              usage_quality, accounting_state, accounting_reason, accounting_period_started_at)
           VALUES ($1,$2,$3,$4,$5,$6,NULL,NULL,$7,0,0,0,'live',$8,$9,$10,$11,$12,
                   'unknown','uncertain','in_flight',
                   (SELECT token_period_started_at FROM organization_ai_budgets
                     WHERE organization_id = $1))
           ON CONFLICT (attempt_id) WHERE attempt_id IS NOT NULL DO NOTHING
           RETURNING id`,
          [
            input.organizationId,
            input.providerId,
            input.providerLabel,
            input.model,
            input.clusterId,
            input.phase,
            input.actorId,
            input.attemptId,
            attemptNumber,
            input.actorId,
            input.sessionId,
            input.phase,
          ],
        );
        if (inserted.rowCount !== 1) {
          const raced = await attemptRow(client, input.organizationId, input.attemptId);
          if (raced !== null) {
            assertAttemptContextMatches(raced, input);
            return { kind: "existing", attempt: summaryFromRow(raced) };
          }
          throw new ConflictError("Identifiant de tentative IA déjà utilisé");
        }
        const created = await attemptRow(client, input.organizationId, input.attemptId);
        if (created === null) throw new ConflictError("Tentative IA introuvable");
        return {
          kind: "created",
          attempt: summaryFromRow(created),
          maxOutputTokens,
        };
      });
    },

    async finalizeAttempt(input): Promise<ProjectAiAttemptSummary> {
      const usage = normalizeProjectAiUsage(input.usage);
      const reason = sanitizeProjectAiAccountingReason(input.reason);
      return withTx(async (client) => {
        const row = await attemptRow(client, input.organizationId, input.attemptId, true);
        if (row === null) throw new ConflictError("Tentative IA introuvable");
        if (row.accounting_state !== "uncertain") return summaryFromRow(row);
        if (usage.quality === "unknown") {
          const updated = await client.query<AttemptRow>(
            `UPDATE ai_usage_events
                SET prompt_tokens=0, completion_tokens=0, total_tokens=0,
                    usage_quality='unknown', accounting_state='uncertain',
                    accounting_reason=COALESCE($3, accounting_reason),
                    finalized_at=COALESCE(finalized_at, now())
              WHERE organization_id=$1 AND attempt_id=$2
              RETURNING ${ATTEMPT_COLUMNS}`,
            [input.organizationId, input.attemptId, reason],
          );
          return summaryFromRow(updated.rows[0] as AttemptRow);
        }
        const oldTotal = Number(row.total_tokens);
        const delta = usage.totalTokens - oldTotal;
        const updated = await client.query<AttemptRow>(
          `UPDATE ai_usage_events
              SET prompt_tokens=$3, completion_tokens=$4, total_tokens=$5,
                  usage_quality=$6, accounting_state='recorded', accounting_reason=NULL,
                  finalized_at=now()
            WHERE organization_id=$1 AND attempt_id=$2
            RETURNING ${ATTEMPT_COLUMNS}`,
          [
            input.organizationId,
            input.attemptId,
            usage.promptTokens,
            usage.completionTokens,
            usage.totalTokens,
            usage.quality,
          ],
        );
        await applyAttemptDeltaForPeriod(client, row, delta);
        return summaryFromRow(updated.rows[0] as AttemptRow);
      });
    },

    async reconcileAttempt(input): Promise<ProjectAiAttemptSummary> {
      const usage = normalizeProjectAiUsage(input.usage);
      const reason = sanitizeProjectAiAccountingReason(input.reason);
      return withTx(async (client) => {
        const row = await attemptRow(client, input.organizationId, input.attemptId, true);
        if (row === null) throw new ConflictError("Tentative IA introuvable");
        if (usage.quality === "unknown") return summaryFromRow(row);
        if (
          (row.accounting_state === "recorded" || row.accounting_state === "reconciled") &&
          sameSettledUsage(row, usage)
        )
          return summaryFromRow(row);
        if (row.accounting_state === "reconciled" && sameSettledUsage(row, usage))
          return summaryFromRow(row);
        const oldTotal = Number(row.total_tokens);
        const delta = usage.totalTokens - oldTotal;
        const updated = await client.query<AttemptRow>(
          `UPDATE ai_usage_events
              SET prompt_tokens=$3, completion_tokens=$4, total_tokens=$5,
                  usage_quality=$6, accounting_state='reconciled', accounting_reason=$7,
                  finalized_at=COALESCE(finalized_at, now()), reconciled_at=now()
            WHERE organization_id=$1 AND attempt_id=$2
            RETURNING ${ATTEMPT_COLUMNS}`,
          [
            input.organizationId,
            input.attemptId,
            usage.promptTokens,
            usage.completionTokens,
            usage.totalTokens,
            usage.quality,
            reason,
          ],
        );
        await applyAttemptDeltaForPeriod(client, row, delta);
        return summaryFromRow(updated.rows[0] as AttemptRow);
      });
    },

    async getAttempt(organizationId, attemptId) {
      const client = await pool.connect();
      try {
        const row = await attemptRow(client, organizationId, attemptId);
        return row === null ? null : summaryFromRow(row);
      } finally {
        client.release();
      }
    },

    async listUncertainAttempts(organizationId, sessionId) {
      const client = await pool.connect();
      try {
        const result = await client.query<AttemptRow>(
          `SELECT ${ATTEMPT_COLUMNS}
             FROM ai_usage_events
            WHERE organization_id=$1 AND attempt_id IS NOT NULL
              AND accounting_state='uncertain'
              AND ($2::uuid IS NULL OR session_id=$2)
            ORDER BY created_at, id`,
          [organizationId, sessionId ?? null],
        );
        return result.rows.map(summaryFromRow);
      } finally {
        client.release();
      }
    },
  };
}
