import type { Pool, PoolClient } from "pg";
import type {
  ProjectFramingReservation,
  ProjectFramingReserveResult,
  ProjectFramingStore,
  ProjectFramingStoreKey,
} from "@/application/ports/project-framing-store";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";

type FramingRow = {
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

export function normalizeStoredFramingResult(raw: unknown): ProjectFramingResult | null {
  if (raw === null || typeof raw !== "object") return null;
  const result = raw as ProjectFramingResult;
  if (
    result.version !== 1 ||
    typeof result.status !== "string" ||
    !Array.isArray(result.framing?.resourceIntents) ||
    !Array.isArray(result.framing?.decisions) ||
    typeof result.revision?.id !== "string"
  )
    return null;
  const ai = result.ai;
  return {
    ...result,
    changes: Array.isArray(result.changes) ? result.changes : [],
    acceptedDeferred: Array.isArray(result.acceptedDeferred) ? result.acceptedDeferred : [],
    replayed: false,
    ai: {
      ...ai,
      unknownAttempts: ai.unknownAttempts ?? 0,
      attempts: ai.attempts ?? [
        {
          attemptId: ai.attemptId,
          attemptNumber: ai.attemptNumber,
          usageQuality: ai.usageQuality,
          totalTokens: ai.totalTokens,
          accountingState: ai.usageQuality === "unknown" ? "uncertain" : "recorded",
        },
      ],
    },
  };
}

function reservationFromRow(row: FramingRow): ProjectFramingReservation | null {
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
  const result = normalizeStoredFramingResult(row.result);
  return result === null ? null : { state: "completed", result };
}

export function pgProjectFramingStore(pool: Pool): ProjectFramingStore {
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
  const selectRow = async (client: PoolClient, key: ProjectFramingStoreKey) =>
    (
      await client.query<FramingRow>(
        `SELECT state, result, failure_code, attempts_used, attempt_ids,
                repair_round, attempt_logs, failure_analysis
           FROM project_brief_framings
          WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4`,
        [key.organizationId, key.actorId, key.sessionId, key.requestHash],
      )
    ).rows[0] ?? null;

  return {
    async firstRequestHash(organizationId, actorId, sessionId) {
      return withOrgTx(organizationId, async (client) => {
        const row = await client.query<{ request_hash: string }>(
          `SELECT request_hash FROM project_brief_framings
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
            ORDER BY created_at, request_hash LIMIT 1`,
          [organizationId, actorId, sessionId],
        );
        return row.rows[0]?.request_hash ?? null;
      });
    },
    async inspect(key) {
      return withOrgTx(key.organizationId, async (client) => {
        const row = await selectRow(client, key);
        return row === null ? null : reservationFromRow(row);
      });
    },
    async reserve(key, options): Promise<ProjectFramingReserveResult> {
      return withOrgTx(key.organizationId, async (client) => {
        const inserted = await client.query(
          `INSERT INTO project_brief_framings
             (organization_id, actor_id, session_id, request_hash, result_version, state, result, repair_round)
           VALUES ($1,$2,$3,$4,1,'reserved',NULL,$5)
           ON CONFLICT (organization_id, actor_id, session_id, request_hash) DO NOTHING
           RETURNING state`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.requestHash,
            options?.repairRound ?? 0,
          ],
        );
        if (inserted.rowCount === 1)
          return { kind: "acquired", repairRound: options?.repairRound ?? 0 };
        let row = await selectRow(client, key);
        if (row === null) throw new Error("Réservation de cadrage illisible");
        if (row.state === "failed" && options?.manualRetry === true) {
          const nextRound = row.repair_round + 1;
          const updated = await client.query(
            `UPDATE project_brief_framings
                SET state='reserved', result=NULL, failure_code=NULL, validation_codes='{}',
                    repair_round=$5, attempts_used=0, attempt_ids='{}', failure_analysis=NULL
              WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4
                AND state='failed' AND repair_round=$6`,
            [
              key.organizationId,
              key.actorId,
              key.sessionId,
              key.requestHash,
              nextRound,
              row.repair_round,
            ],
          );
          if (updated.rowCount === 1) return { kind: "acquired", repairRound: nextRound };
          row = await selectRow(client, key);
          if (row === null) throw new Error("Réservation de cadrage illisible");
        }
        const reservation = reservationFromRow(row);
        if (reservation === null) throw new Error("Réservation de cadrage illisible");
        return { kind: "existing", reservation };
      });
    },
    async beginAttempt(key, attemptId): Promise<number> {
      return withOrgTx(key.organizationId, async (client) => {
        if (!/^[0-9a-f-]{36}$/i.test(attemptId))
          throw new Error("Identité de tentative D1 invalide");
        const updated = await client.query<{ attempts_used: number }>(
          `UPDATE project_brief_framings
              SET attempts_used = attempts_used + 1,
                  attempt_ids = array_append(attempt_ids, $5::uuid)
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4
              AND state='reserved'
            RETURNING attempts_used`,
          [key.organizationId, key.actorId, key.sessionId, key.requestHash, attemptId],
        );
        const attempts = updated.rows[0]?.attempts_used;
        if (attempts === undefined) throw new Error("Réservation de cadrage non active");
        return attempts;
      });
    },
    async complete(key, result) {
      return withOrgTx(key.organizationId, async (client) => {
        const updated = await client.query<{ result: unknown }>(
          `UPDATE project_brief_framings
              SET state='completed', result=$5::jsonb, failure_code=NULL
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4
              AND state='reserved'
            RETURNING result`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.requestHash,
            JSON.stringify({ ...result, replayed: false }),
          ],
        );
        if (updated.rows[0] !== undefined) {
          const normalized = normalizeStoredFramingResult(updated.rows[0].result);
          if (normalized !== null) return normalized;
        }
        const row = await selectRow(client, key);
        const reservation = row === null ? null : reservationFromRow(row);
        if (reservation?.state === "completed") return reservation.result;
        throw new Error("Résultat de cadrage non persisté");
      });
    },
    async fail(key, failureCode, validationCodes = [], repair) {
      const code = FAILURE_CODE.test(failureCode) ? failureCode : "framing_failed";
      await withOrgTx(key.organizationId, async (client) => {
        await client.query(
          `UPDATE project_brief_framings
              SET state='failed', result=NULL, failure_code=$5, validation_codes=$6::text[],
                  attempt_logs=$7::jsonb, failure_analysis=$8::jsonb
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND request_hash=$4
              AND state='reserved'`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.requestHash,
            code,
            validationCodes.slice(0, 24),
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
    async findCompletedBySession(organizationId, actorId, sessionId) {
      return withOrgTx(organizationId, async (client) => {
        const row = await client.query<{
          request_hash: string;
          result: unknown;
        }>(
          `SELECT request_hash, result FROM project_brief_framings
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
              AND state='completed' AND result IS NOT NULL
            ORDER BY created_at DESC LIMIT 1`,
          [organizationId, actorId, sessionId],
        );
        const found = row.rows[0];
        if (found === undefined) return null;
        const result = normalizeStoredFramingResult(found.result);
        return result === null ? null : { requestHash: found.request_hash, result };
      });
    },
  };
}
