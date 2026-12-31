import type { Pool, PoolClient } from "pg";
import type {
  ProjectSpecGenerationReservation,
  ProjectSpecGenerationStore,
  ProjectSpecGenerationStoreKey,
} from "@/application/ports/project-spec-generation-store";
import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";

type GenerationRow = {
  state: "reserved" | "completed" | "failed";
  result: unknown;
  failure_code: string | null;
  attempts_used: number;
  attempt_ids: string[];
  repair_round: number;
  attempt_logs: unknown;
  failure_analysis: unknown;
};
const FAILURE_CODE = /^[a-z0-9_.:-]{1,80}$/;

function normalizeResult(raw: unknown): ProjectSpecGenerationResult | null {
  if (raw === null || typeof raw !== "object") return null;
  const result = raw as ProjectSpecGenerationResult;
  if (result.version !== 1 || typeof result.status !== "string") return null;
  return { ...result, replayed: false };
}
function reservationFromRow(row: GenerationRow): ProjectSpecGenerationReservation | null {
  if (row.state === "reserved")
    return {
      state: "reserved",
      attemptsUsed: row.attempts_used,
      attemptIds: [...row.attempt_ids],
    };
  if (row.state === "failed")
    return {
      state: "failed",
      failureCode: row.failure_code,
      repairRound: row.repair_round,
      attemptLogs: row.attempt_logs,
      failureAnalysis: row.failure_analysis,
    };
  const result = normalizeResult(row.result);
  return result === null ? null : { state: "completed", result };
}

export function pgProjectSpecGenerationStore(pool: Pool): ProjectSpecGenerationStore {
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
  const selectRow = async (client: PoolClient, key: ProjectSpecGenerationStoreKey) =>
    (
      await client.query<GenerationRow>(
        `SELECT state, result, failure_code, attempts_used, attempt_ids,
                repair_round, attempt_logs, failure_analysis
           FROM project_spec_generations
          WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4`,
        [key.organizationId, key.actorId, key.sessionId, key.generationHash],
      )
    ).rows[0] ?? null;

  return {
    async inspect(key) {
      return withOrgTx(key.organizationId, async (client) => {
        const row = await selectRow(client, key);
        return row === null ? null : reservationFromRow(row);
      });
    },
    async reserve(key, framingRequestHash, options) {
      return withOrgTx(key.organizationId, async (client) => {
        const inserted = await client.query(
          `INSERT INTO project_spec_generations
             (organization_id, actor_id, session_id, generation_hash, framing_request_hash,
              state, result, repair_round)
           VALUES ($1,$2,$3,$4,$5,'reserved',NULL,$6)
           ON CONFLICT (organization_id, actor_id, session_id, generation_hash) DO NOTHING
           RETURNING state`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            framingRequestHash,
            options?.repairRound ?? 0,
          ],
        );
        if (inserted.rowCount === 1)
          return { kind: "acquired", repairRound: options?.repairRound ?? 0 };
        const row = await selectRow(client, key);
        if (row === null) throw new Error("Réservation de génération illisible");
        if (
          row.state === "failed" &&
          (options?.manualRetry === true ||
            (options?.repairRound !== undefined && options.repairRound > row.repair_round))
        ) {
          const nextRound = Math.max(row.repair_round + 1, options?.repairRound ?? 0);
          await client.query(
            `UPDATE project_spec_generations
                SET state='reserved', result=NULL, failure_code=NULL,
                    repair_round=$6, attempts_used=0, attempt_ids='{}', failure_analysis=NULL
              WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
                AND framing_request_hash=$5`,
            [
              key.organizationId,
              key.actorId,
              key.sessionId,
              key.generationHash,
              framingRequestHash,
              nextRound,
            ],
          );
          return { kind: "acquired", repairRound: nextRound };
        }
        const reservation = reservationFromRow(row);
        if (reservation === null) throw new Error("Réservation de génération illisible");
        return { kind: "existing", reservation };
      });
    },
    async beginAttempt(key, attemptId) {
      return withOrgTx(key.organizationId, async (client) => {
        if (!/^[0-9a-f-]{36}$/i.test(attemptId))
          throw new Error("Identité de tentative D1 invalide");
        const updated = await client.query<{ attempts_used: number }>(
          `UPDATE project_spec_generations
              SET attempts_used = attempts_used + 1,
                  attempt_ids = array_append(attempt_ids, $5::uuid)
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'
            RETURNING attempts_used`,
          [key.organizationId, key.actorId, key.sessionId, key.generationHash, attemptId],
        );
        const attempts = updated.rows[0]?.attempts_used;
        if (attempts === undefined) throw new Error("Réservation de génération non active");
        return attempts;
      });
    },
    async complete(key, result) {
      return withOrgTx(key.organizationId, async (client) => {
        const updated = await client.query<{ result: unknown }>(
          `UPDATE project_spec_generations
              SET state='completed', result=$5::jsonb, failure_code=NULL
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'
            RETURNING result`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            JSON.stringify({ ...result, replayed: false }),
          ],
        );
        if (updated.rows[0] !== undefined) {
          const normalized = normalizeResult(updated.rows[0].result);
          if (normalized !== null) return normalized;
        }
        const row = await selectRow(client, key);
        const reservation = row === null ? null : reservationFromRow(row);
        if (reservation?.state === "completed") return reservation.result;
        throw new Error("Résultat de génération non persisté");
      });
    },
    async fail(key, failureCode, repair) {
      const code = FAILURE_CODE.test(failureCode) ? failureCode : "generation_failed";
      await withOrgTx(key.organizationId, async (client) => {
        await client.query(
          `UPDATE project_spec_generations
              SET state='failed', result=NULL, failure_code=$5,
                  attempt_logs=$6::jsonb, failure_analysis=$7::jsonb
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            code,
            JSON.stringify(repair?.attemptLogs ?? []),
            repair?.failureAnalysis === undefined ? null : JSON.stringify(repair.failureAnalysis),
          ],
        );
      });
    },
    async find(key) {
      const reservation = await this.inspect(key);
      return reservation?.state === "completed" ? reservation.result : null;
    },
  };
}
