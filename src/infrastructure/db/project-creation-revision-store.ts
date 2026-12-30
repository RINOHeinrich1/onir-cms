import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type {
  ConfirmProjectCreationRevisionResult,
  CreateProjectCreationRevisionInput,
  CreateProjectCreationRevisionResult,
  ProjectCreationRevisionStore,
} from "@/application/ports/project-creation-revision-store";
import type {
  ProjectFramingAiProvenance,
  ProjectFramingDraft,
  ProjectFramingResult,
  ProjectTemplateRecommendation,
} from "@/domain/project-bundle/brief-framing";
import type { ProjectBrief } from "@/domain/project-bundle/contracts";
import type {
  ProjectCreationRevision,
  ProjectCreationRevisionProvenance,
  ProjectCreationRevisionStatus,
} from "@/domain/project-bundle/creation-revision";

type RevisionRow = {
  id: string;
  organization_id: string;
  actor_id: string;
  session_id: string;
  revision_number: number;
  status: ProjectCreationRevisionStatus;
  parent_revision_id: string | null;
  framing_request_hash: string;
  request: string;
  brief: unknown;
  framing: unknown;
  decisions: unknown;
  resource_intents: unknown;
  criteria: unknown;
  recommendations: unknown;
  inventory_summary: unknown;
  ai: unknown;
  provenance: unknown;
  canonical_digest: string;
  source_answer_hash: string | null;
  deferred_accepted: unknown;
  created_at: Date;
  confirmed_at: Date | null;
};

const COLUMNS = `id, organization_id, actor_id, session_id, revision_number, status,
  parent_revision_id, framing_request_hash, request, brief, framing, decisions,
  resource_intents, criteria, recommendations, inventory_summary, ai, provenance,
  canonical_digest, source_answer_hash, deferred_accepted, created_at, confirmed_at`;

function revisionFromRow(row: RevisionRow): ProjectCreationRevision {
  const framing = {
    ...(row.framing as ProjectFramingDraft["framing"]),
    resourceIntents: row.resource_intents as ProjectFramingDraft["framing"]["resourceIntents"],
    decisions: row.decisions as ProjectFramingDraft["framing"]["decisions"],
    criteria: row.criteria as ProjectFramingDraft["framing"]["criteria"],
  };
  return {
    id: row.id,
    organizationId: row.organization_id,
    actorId: row.actor_id,
    sessionId: row.session_id,
    revisionNumber: row.revision_number,
    status: row.status,
    parentRevisionId: row.parent_revision_id,
    framingRequestHash: row.framing_request_hash,
    request: row.request,
    brief: row.brief as ProjectBrief,
    framing,
    recommendations: row.recommendations as readonly ProjectTemplateRecommendation[],
    inventorySummary: row.inventory_summary as ProjectFramingResult["inventorySummary"],
    ai: row.ai as ProjectFramingAiProvenance,
    provenance: row.provenance as ProjectCreationRevisionProvenance,
    canonicalDigest: row.canonical_digest,
    sourceAnswerHash: row.source_answer_hash,
    deferredAccepted: (row.deferred_accepted ?? []) as ProjectCreationRevision["deferredAccepted"],
    createdAt: row.created_at.toISOString(),
    confirmedAt: row.confirmed_at?.toISOString() ?? null,
  };
}

export function pgProjectCreationRevisionStore(pool: Pool): ProjectCreationRevisionStore {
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
  const selectRow = async (client: PoolClient, sql: string, params: unknown[]) =>
    (await client.query<RevisionRow>(sql, params)).rows[0] ?? null;
  const current = async (client: PoolClient, org: string, actor: string, session: string) =>
    selectRow(
      client,
      `SELECT ${COLUMNS} FROM project_creation_revisions
        WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
        ORDER BY revision_number DESC LIMIT 1 FOR UPDATE`,
      [org, actor, session],
    );

  return {
    async getCurrent(organizationId, actorId, sessionId) {
      return withOrgTx(organizationId, async (client) => {
        const row = await selectRow(
          client,
          `SELECT ${COLUMNS} FROM project_creation_revisions
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
            ORDER BY revision_number DESC LIMIT 1`,
          [organizationId, actorId, sessionId],
        );
        return row === null ? null : revisionFromRow(row);
      });
    },
    async getById(organizationId, actorId, sessionId, revisionId) {
      return withOrgTx(organizationId, async (client) => {
        const row = await selectRow(
          client,
          `SELECT ${COLUMNS} FROM project_creation_revisions
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND id=$4`,
          [organizationId, actorId, sessionId, revisionId],
        );
        return row === null ? null : revisionFromRow(row);
      });
    },
    async getConfirmedCurrent(organizationId, actorId, sessionId, revisionId) {
      return withOrgTx(organizationId, async (client) => {
        const row = await selectRow(
          client,
          `SELECT ${COLUMNS} FROM project_creation_revisions r
            WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.session_id=$3
              AND r.id=$4 AND r.status='confirmed'
              AND r.revision_number = (
                SELECT max(revision_number) FROM project_creation_revisions
                 WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
              )`,
          [organizationId, actorId, sessionId, revisionId],
        );
        return row === null ? null : revisionFromRow(row);
      });
    },
    async findByAnswerHash(organizationId, actorId, sessionId, answerHash) {
      return withOrgTx(organizationId, async (client) => {
        const row = await selectRow(
          client,
          `SELECT ${COLUMNS} FROM project_creation_revisions
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
              AND source_answer_hash=$4`,
          [organizationId, actorId, sessionId, answerHash],
        );
        return row === null ? null : revisionFromRow(row);
      });
    },
    async createRevision(
      input: CreateProjectCreationRevisionInput,
    ): Promise<CreateProjectCreationRevisionResult> {
      return withOrgTx(input.organizationId, async (client) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('onir_project_creation_revision'), hashtext($1))",
          [`${input.organizationId}:${input.sessionId}`],
        );
        if (input.sourceAnswerHash !== undefined && input.sourceAnswerHash !== null) {
          const existing = await selectRow(
            client,
            `SELECT ${COLUMNS} FROM project_creation_revisions
              WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND source_answer_hash=$4`,
            [input.organizationId, input.actorId, input.sessionId, input.sourceAnswerHash],
          );
          if (existing !== null) return { kind: "replayed", revision: revisionFromRow(existing) };
        }
        const latest = await current(client, input.organizationId, input.actorId, input.sessionId);
        if (input.expectedRevision === null) {
          if (latest !== null)
            return { kind: "stale", currentRevisionNumber: latest.revision_number };
        } else if (latest === null || latest.revision_number !== input.expectedRevision) {
          return { kind: "stale", currentRevisionNumber: latest?.revision_number ?? null };
        }
        const nextNumber = (latest?.revision_number ?? 0) + 1;
        if (latest !== null)
          await client.query(
            `UPDATE project_creation_revisions
                SET status='superseded', superseded_at=now()
              WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
                AND status IN ('proposed','confirmed')`,
            [input.organizationId, input.actorId, input.sessionId],
          );
        const id = randomUUID();
        const inserted = await client.query<RevisionRow>(
          `INSERT INTO project_creation_revisions
             (id, organization_id, actor_id, session_id, revision_number, status,
              parent_revision_id, framing_request_hash, request, brief, framing,
              decisions, resource_intents, criteria, recommendations, inventory_summary,
              ai, provenance, canonical_digest, source_answer_hash)
           VALUES ($1,$2,$3,$4,$5,'proposed',$6,$7,$8,$9::jsonb,$10::jsonb,
                   $11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,
                   $16::jsonb,$17::jsonb,$18,$19)
           RETURNING ${COLUMNS}`,
          [
            id,
            input.organizationId,
            input.actorId,
            input.sessionId,
            nextNumber,
            latest?.id ?? null,
            input.framingRequestHash,
            input.request,
            JSON.stringify(input.brief),
            JSON.stringify(input.framing),
            JSON.stringify(input.framing.decisions),
            JSON.stringify(input.framing.resourceIntents),
            JSON.stringify(input.framing.criteria),
            JSON.stringify(input.recommendations),
            JSON.stringify(input.inventorySummary),
            JSON.stringify(input.ai),
            JSON.stringify(input.provenance),
            input.canonicalDigest,
            input.sourceAnswerHash ?? null,
          ],
        );
        return { kind: "created", revision: revisionFromRow(inserted.rows[0] as RevisionRow) };
      });
    },
    async confirmRevision(
      organizationId,
      actorId,
      sessionId,
      revisionId,
      expectedRevision,
      updates,
    ): Promise<ConfirmProjectCreationRevisionResult> {
      return withOrgTx(organizationId, async (client) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('onir_project_creation_revision'), hashtext($1))",
          [`${organizationId}:${sessionId}`],
        );
        const latest = await current(client, organizationId, actorId, sessionId);
        if (latest === null) return { kind: "not_found" };
        if (latest.id !== revisionId || latest.revision_number !== expectedRevision)
          return { kind: "stale", currentRevisionNumber: latest.revision_number };
        if (latest.status !== "proposed") return { kind: "not_proposed" };
        const updated = await client.query<RevisionRow>(
          `UPDATE project_creation_revisions
              SET status='confirmed', confirmed_at=now(), superseded_at=NULL,
                  recommendations=COALESCE($5::jsonb, recommendations),
                  inventory_summary=COALESCE($6::jsonb, inventory_summary),
                  deferred_accepted=COALESCE($7::jsonb, deferred_accepted)
            WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND id=$4
              AND status='proposed'
            RETURNING ${COLUMNS}`,
          [
            organizationId,
            actorId,
            sessionId,
            revisionId,
            updates?.recommendations === undefined ? null : JSON.stringify(updates.recommendations),
            updates?.inventorySummary === undefined
              ? null
              : JSON.stringify(updates.inventorySummary),
            updates?.deferredAccepted === undefined
              ? null
              : JSON.stringify(updates.deferredAccepted),
          ],
        );
        const row = updated.rows[0];
        if (row === undefined) return { kind: "not_proposed" };
        return { kind: "confirmed", revision: revisionFromRow(row) };
      });
    },
  };
}
