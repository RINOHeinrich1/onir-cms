import type { Pool, PoolClient } from "pg";
import type {
  ProjectSpecGenerationAttemptContext,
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
  working_state: unknown;
  previous_result: unknown;
  attempt_turn: number;
  owner_execution_id: string | null;
};
const FAILURE_CODE = /^[a-z0-9_.:-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeResult(raw: unknown): ProjectSpecGenerationResult | null {
  if (raw === null || typeof raw !== "object") return null;
  const result = raw as ProjectSpecGenerationResult;
  if (result.version !== 1 || typeof result.status !== "string") return null;
  return { ...result, replayed: false };
}
function resultExecutable(raw: unknown): boolean {
  if (raw === null || typeof raw !== "object") return false;
  const result = raw as { status?: unknown; specValid?: unknown };
  return result.status === "spec_valid" && result.specValid === true;
}
function reservationFromRow(row: GenerationRow): ProjectSpecGenerationReservation | null {
  const base = {
    workingState: row.working_state,
    attemptTurn: row.attempt_turn,
    ownerExecutionId: row.owner_execution_id,
  };
  if (row.state === "reserved")
    return {
      state: "reserved",
      attemptsUsed: row.attempts_used,
      attemptIds: [...row.attempt_ids],
      ...base,
    };
  if (row.state === "failed")
    return {
      state: "failed",
      failureCode: row.failure_code,
      repairRound: row.repair_round,
      attemptLogs: row.attempt_logs,
      failureAnalysis: row.failure_analysis,
      previousResult: row.previous_result,
      ...base,
    };
  const result = normalizeResult(row.result);
  return result === null ? null : { state: "completed", result, ...base };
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
        `SELECT state, result, failure_code, attempts_used, attempt_ids, repair_round,
                attempt_logs, failure_analysis, working_state, previous_result,
                attempt_turn, owner_execution_id
           FROM project_spec_generations
          WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4`,
        [key.organizationId, key.actorId, key.sessionId, key.generationHash],
      )
    ).rows[0] ?? null;
  const validExecution = (value: string | undefined): string | null =>
    value !== undefined && UUID.test(value) ? value : null;
  const validTurn = (value: number | undefined): number | null =>
    value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;

  return {
    async saveDerivedPreparation(source, result, operation = "collection") {
      if (!result.generationHash || !result.framingRequestHash || result.status !== "spec_valid")
        throw new Error("Préparation dérivée invalide.");
      const generationHash = result.generationHash;
      return withOrgTx(source.organizationId, async (client) => {
        // INSERT atomique : pas de réservation orpheline si la réponse est perdue.
        await client.query(
          `INSERT INTO project_spec_generations
             (organization_id,actor_id,session_id,generation_hash,framing_request_hash,state,result)
           SELECT organization_id,actor_id,session_id,$5,framing_request_hash,'completed',$6::jsonb
           FROM project_spec_generations
           WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
             AND state='completed' AND result->>'status'=$8 AND framing_request_hash=$7
           ON CONFLICT (organization_id,actor_id,session_id,generation_hash) DO NOTHING`,
          [
            source.organizationId,
            source.actorId,
            source.sessionId,
            source.generationHash,
            generationHash,
            JSON.stringify(result),
            result.framingRequestHash,
            operation === "presentation" ? "spec_valid" : "blocked",
          ],
        );
        const row = await selectRow(client, { ...source, generationHash });
        const saved = row?.state === "completed" ? normalizeResult(row.result) : null;
        if (!saved || saved.specHash !== result.specHash || saved.status !== "spec_valid")
          throw new Error("Préparation source obsolète.");
        return saved;
      });
    },
    async inspect(key) {
      return withOrgTx(key.organizationId, async (client) => {
        const row = await selectRow(client, key);
        return row === null ? null : reservationFromRow(row);
      });
    },
    async reserve(key, framingRequestHash, options) {
      return withOrgTx(key.organizationId, async (client) => {
        const executionId = validExecution(options?.executionId);
        const inserted = await client.query<{ attempt_turn: number }>(
          `INSERT INTO project_spec_generations
             (organization_id, actor_id, session_id, generation_hash, framing_request_hash,
              state, result, repair_round, attempt_turn, owner_execution_id, last_activity_at)
           VALUES ($1,$2,$3,$4,$5,'reserved',NULL,$6,$6,$7,now())
           ON CONFLICT (organization_id, actor_id, session_id, generation_hash) DO NOTHING
           RETURNING attempt_turn`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            framingRequestHash,
            options?.repairRound ?? 0,
            executionId,
          ],
        );
        if ((inserted.rowCount ?? 0) === 1)
          return {
            kind: "acquired",
            repairRound: options?.repairRound ?? 0,
            turn: inserted.rows[0]?.attempt_turn ?? options?.repairRound ?? 0,
          };
        const row = await selectRow(client, key);
        if (row === null) throw new Error("Réservation de génération illisible");
        const wantsRevive = options?.manualRetry === true;
        const nonExecutable =
          row.state === "failed" || (row.state === "completed" && !resultExecutable(row.result));
        const nextRound = row.repair_round + 1;
        if (wantsRevive && nonExecutable) {
          // Transition atomique sur l'état/tour observés ; un concurrent perdant
          // relit ensuite la réservation existante sans second appel.
          const revived = await client.query<{ attempt_turn: number; repair_round: number }>(
            `UPDATE project_spec_generations
                SET state='reserved', result=NULL, failure_code=NULL,
                    repair_round=$8, attempts_used=0, attempt_ids='{}',
                    failure_analysis=NULL,
                    previous_result = CASE WHEN state='completed' THEN result ELSE previous_result END,
                    attempt_turn = attempt_turn + 1,
                    owner_execution_id = COALESCE($9, owner_execution_id),
                    last_activity_at = now()
              WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
                AND framing_request_hash=$5 AND state=$6 AND repair_round=$7
                AND NOT (
                  state='completed' AND EXISTS (
                    SELECT 1 FROM project_creations f
                     WHERE f.organization_id=$1 AND f.actor_id=$2
                       AND f.generation_hash=$4 AND f.project_id IS NOT NULL
                  )
                )
              RETURNING attempt_turn, repair_round`,
            [
              key.organizationId,
              key.actorId,
              key.sessionId,
              key.generationHash,
              framingRequestHash,
              row.state,
              row.repair_round,
              nextRound,
              executionId,
            ],
          );
          if ((revived.rowCount ?? 0) === 1) {
            const updated = revived.rows[0]!;
            return {
              kind: "acquired",
              repairRound: updated.repair_round,
              turn: updated.attempt_turn,
            };
          }
        }
        const latest = await selectRow(client, key);
        const reservation = latest === null ? null : reservationFromRow(latest);
        if (reservation === null) throw new Error("Réservation de génération illisible");
        return { kind: "existing", reservation };
      });
    },
    async beginAttempt(key, attemptId, context) {
      return withOrgTx(key.organizationId, async (client) => {
        if (!/^[0-9a-f-]{36}$/i.test(attemptId))
          throw new Error("Identité de tentative D1 invalide");
        const executionId = validExecution(context?.executionId);
        const turn = validTurn(context?.turn);
        const updated = await client.query<{ attempts_used: number; repair_round: number }>(
          `UPDATE project_spec_generations
              SET attempts_used = attempts_used + 1,
                  attempt_ids = array_append(attempt_ids, $5::uuid),
                  owner_execution_id = COALESCE($6::uuid, owner_execution_id),
                  attempt_turn = COALESCE($7::integer, attempt_turn),
                  last_activity_at = now()
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'
              AND ($6::uuid IS NULL OR owner_execution_id IS NULL OR owner_execution_id=$6::uuid)
              AND ($7::integer IS NULL OR attempt_turn=$7::integer)
            RETURNING attempts_used, repair_round`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            attemptId,
            executionId,
            turn,
          ],
        );
        const attempts = updated.rows[0]?.attempts_used;
        if (attempts === undefined) throw new Error("Réservation de génération non active");
        const repairRound = updated.rows[0]?.repair_round ?? 0;
        await client.query(
          `INSERT INTO project_ai_repair_runs
             (organization_id, actor_id, session_id, phase, dedup_key, repair_round, state,
              attempts_used, attempt_ids, execution_id, attempt_turn, started_at, updated_at)
           VALUES ($1,$2,$3,'spec',$4,$5,'running',0,'{}',$6,$7,now(),now())
           ON CONFLICT (organization_id, actor_id, session_id, phase, dedup_key, repair_round)
           DO UPDATE SET
             state = CASE WHEN project_ai_repair_runs.state='completed' THEN 'completed' ELSE 'running' END,
             execution_id = COALESCE(EXCLUDED.execution_id, project_ai_repair_runs.execution_id),
             attempt_turn = EXCLUDED.attempt_turn,
             started_at = COALESCE(project_ai_repair_runs.started_at, now()),
             finished_at = CASE WHEN project_ai_repair_runs.state='completed' THEN project_ai_repair_runs.finished_at ELSE NULL END,
             updated_at = now()`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            repairRound,
            executionId,
            turn ?? repairRound,
          ],
        );
        await client.query(
          `UPDATE project_ai_repair_runs
              SET attempts_used = attempts_used + 1,
                  attempt_ids = array_append(attempt_ids, $7::uuid),
                  execution_id = COALESCE($8::uuid, execution_id),
                  attempt_turn = COALESCE($9::integer, attempt_turn),
                  updated_at = now()
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
              AND phase='spec' AND dedup_key=$4 AND repair_round=$5
              AND state <> 'completed'
              AND $6::uuid IS NOT NULL`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            repairRound,
            attemptId,
            attemptId,
            executionId,
            turn,
          ],
        );
        return attempts;
      });
    },
    async saveCandidate(key, candidate, context) {
      return withOrgTx(key.organizationId, async (client) => {
        const executionId = validExecution(context?.executionId);
        const turn = validTurn(context?.turn);
        const updated = await client.query(
          `UPDATE project_spec_generations
              SET working_state=$5::jsonb,
                  workspace_version=COALESCE(($5::jsonb->>'version')::smallint, workspace_version),
                  owner_execution_id=COALESCE($6::uuid, owner_execution_id),
                  attempt_turn=COALESCE($7::integer, attempt_turn),
                  last_activity_at=now()
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'
              AND ($6::uuid IS NULL OR owner_execution_id IS NULL OR owner_execution_id=$6::uuid)
              AND ($7::integer IS NULL OR attempt_turn=$7::integer)`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            JSON.stringify(candidate),
            executionId,
            turn,
          ],
        );
        if ((updated.rowCount ?? 0) === 1) return { saved: true, state: "reserved" as const };
        const row = await selectRow(client, key);
        if (row === null) return { saved: false, state: "missing" as const };
        if (
          (executionId !== null &&
            row.owner_execution_id !== null &&
            row.owner_execution_id !== executionId) ||
          (turn !== null && row.attempt_turn !== turn)
        )
          return {
            saved: false,
            state: row.state === "reserved" ? ("owner_mismatch" as const) : row.state,
          };
        return { saved: false, state: row.state };
      });
    },
    async complete(key, result, context) {
      return withOrgTx(key.organizationId, async (client) => {
        const executionId = validExecution(context?.executionId);
        const turn = validTurn(context?.turn);
        const updated = await client.query<{ result: unknown }>(
          `UPDATE project_spec_generations
              SET state='completed', result=$5::jsonb, failure_code=NULL,
                  failure_analysis=NULL,
                  working_state = CASE WHEN ($5::jsonb)->>'status' = 'spec_valid' THEN NULL ELSE working_state END,
                  last_activity_at=now()
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'
              AND ($6::uuid IS NULL OR owner_execution_id IS NULL OR owner_execution_id=$6::uuid)
              AND ($7::integer IS NULL OR attempt_turn=$7::integer)
            RETURNING result`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            JSON.stringify({ ...result, replayed: false }),
            executionId,
            turn,
          ],
        );
        if (updated.rows[0] !== undefined) {
          await client.query(
            `UPDATE project_ai_repair_runs r
                SET state='completed', failure_code=NULL, failure_analysis=NULL,
                    attempt_logs='[]'::jsonb, finished_at=now(), updated_at=now()
               FROM project_spec_generations g
              WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.session_id=$3
                AND r.phase='spec' AND r.dedup_key=g.generation_hash
                AND r.repair_round=g.repair_round
                AND g.organization_id=$1 AND g.actor_id=$2 AND g.session_id=$3
                AND g.generation_hash=$4
                AND r.state <> 'completed'`,
            [key.organizationId, key.actorId, key.sessionId, key.generationHash],
          );
          const normalized = normalizeResult(updated.rows[0].result);
          if (normalized !== null) return normalized;
        }
        const row = await selectRow(client, key);
        const reservation = row === null ? null : reservationFromRow(row);
        if (reservation?.state === "completed") return reservation.result;
        throw new Error("Résultat de génération non persisté");
      });
    },
    async fail(key, failureCode, repair, context) {
      const code = FAILURE_CODE.test(failureCode) ? failureCode : "generation_failed";
      const executionId = validExecution(context?.executionId);
      const turn = validTurn(context?.turn);
      await withOrgTx(key.organizationId, async (client) => {
        const failed = await client.query<{ repair_round: number }>(
          `UPDATE project_spec_generations
              SET state='failed', result=NULL, failure_code=$5,
                  attempt_logs=$6::jsonb, failure_analysis=$7::jsonb,
                  last_activity_at=now()
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND generation_hash=$4
              AND state='reserved'
              AND ($8::uuid IS NULL OR owner_execution_id IS NULL OR owner_execution_id=$8::uuid)
              AND ($9::integer IS NULL OR attempt_turn=$9::integer)
            RETURNING repair_round`,
          [
            key.organizationId,
            key.actorId,
            key.sessionId,
            key.generationHash,
            code,
            JSON.stringify(repair?.attemptLogs ?? []),
            repair?.failureAnalysis === undefined ? null : JSON.stringify(repair.failureAnalysis),
            executionId,
            turn,
          ],
        );
        const repairRound = failed.rows[0]?.repair_round;
        if (repairRound !== undefined) {
          await client.query(
            `UPDATE project_ai_repair_runs
                SET state='failed', failure_code=$6,
                    attempt_logs=$7::jsonb, failure_analysis=$8::jsonb,
                    execution_id=COALESCE($9, execution_id),
                    finished_at=now(), updated_at=now()
              WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
                AND phase='spec' AND dedup_key=$4 AND repair_round=$5
                AND state <> 'completed'`,
            [
              key.organizationId,
              key.actorId,
              key.sessionId,
              key.generationHash,
              repairRound,
              code,
              JSON.stringify(repair?.attemptLogs ?? []),
              repair?.failureAnalysis === undefined ? null : JSON.stringify(repair.failureAnalysis),
              executionId,
            ],
          );
        }
      });
    },
    async find(key) {
      const reservation = await this.inspect(key);
      return reservation?.state === "completed" ? reservation.result : null;
    },
  };
}
