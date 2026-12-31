import type { Pool, PoolClient } from "pg";
import type {
  ProjectAiRepairFailure,
  ProjectAiRepairStore,
} from "@/application/ports/project-ai-repair-store";

export function pgProjectAiRepairStore(pool: Pool): ProjectAiRepairStore {
  const withOrgTx = async <T>(
    organizationId: string,
    run: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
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
    async findFailure(organizationId, actorId, sessionId, phase, dedupKey, repairRound) {
      return withOrgTx(organizationId, async (client) => {
        const found = await client.query<{ failure_analysis: unknown; repair_round: number }>(
          `SELECT failure_analysis, repair_round FROM project_ai_repair_runs
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND phase=$4
              AND dedup_key=$5 AND repair_round=$6 AND state='failed'
            LIMIT 1`,
          [organizationId, actorId, sessionId, phase, dedupKey, repairRound],
        );
        return found.rows[0] == null
          ? null
          : ({
              failureAnalysis: found.rows[0].failure_analysis,
              repairRound: found.rows[0].repair_round,
            } satisfies ProjectAiRepairFailure);
      });
    },
    async findLatestFailure(organizationId, actorId, sessionId, phase, dedupKey) {
      return withOrgTx(organizationId, async (client) => {
        const found = await client.query<{ failure_analysis: unknown; repair_round: number }>(
          `SELECT failure_analysis, repair_round FROM project_ai_repair_runs
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND phase=$4
              AND dedup_key=$5 AND state='failed'
            ORDER BY repair_round DESC LIMIT 1`,
          [organizationId, actorId, sessionId, phase, dedupKey],
        );
        return found.rows[0] == null
          ? null
          : ({
              failureAnalysis: found.rows[0].failure_analysis,
              repairRound: found.rows[0].repair_round,
            } satisfies ProjectAiRepairFailure);
      });
    },
    async saveFailure(
      organizationId,
      actorId,
      sessionId,
      phase,
      dedupKey,
      repairRound,
      failureCode,
      attemptLogs,
      failureAnalysis,
      attemptsUsed,
    ) {
      await withOrgTx(organizationId, async (client) => {
        await client.query(
          `INSERT INTO project_ai_repair_runs
             (organization_id, actor_id, session_id, phase, dedup_key, repair_round, state,
              failure_code, attempts_used, attempt_logs, failure_analysis)
           VALUES ($1,$2,$3,$4,$5,$6,'failed',$7,$8,$9::jsonb,$10::jsonb)
           ON CONFLICT (organization_id, actor_id, session_id, phase, dedup_key, repair_round)
           DO UPDATE SET state='failed', failure_code=EXCLUDED.failure_code,
             attempts_used=EXCLUDED.attempts_used, attempt_logs=EXCLUDED.attempt_logs,
             failure_analysis=EXCLUDED.failure_analysis, updated_at=now()`,
          [
            organizationId,
            actorId,
            sessionId,
            phase,
            dedupKey,
            repairRound,
            failureCode.slice(0, 80),
            attemptsUsed,
            JSON.stringify(attemptLogs),
            JSON.stringify(failureAnalysis),
          ],
        );
      });
    },
  };
}
