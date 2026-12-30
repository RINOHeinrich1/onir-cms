import type { Pool, PoolClient } from "pg";
import { ConflictError } from "@/application/errors";
import type {
  CommitFactRevalidationInput,
  CreateProjectCreationFlowInput,
  ProjectCreationFlow,
  ProjectCreationFlowPatch,
  ProjectCreationFlowStore,
  ProjectCreationStatus,
} from "@/application/ports/project-creation-flow-store";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseFicheStatuses } from "@/domain/entities/fiche-status";
import { reuseModelFingerprint } from "@/domain/project-bundle/reuse-provenance";
import { tenantQuery, withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

type FlowRow = {
  id: string;
  state_token: string;
  organization_id: string;
  actor_id: string;
  auth_session_id: string;
  request: string;
  use_existing_resources: boolean;
  idempotency_key: string;
  status: ProjectCreationStatus;
  revision_id: string | null;
  revision_number: number | null;
  revision_digest: string | null;
  generation_hash: string | null;
  rendering: "template" | "native" | null;
  selected_template: unknown;
  plan_basis_hash: string | null;
  plan_hash: string | null;
  choices: unknown;
  commit_idempotency_key: string;
  project_id: string | null;
  error_code: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};
const COLUMNS =
  "id, state_token, organization_id, actor_id, auth_session_id, request, use_existing_resources, idempotency_key, status, revision_id, revision_number, revision_digest, generation_hash, rendering, selected_template, plan_basis_hash, plan_hash, choices, commit_idempotency_key, project_id, error_code, created_at, updated_at";
const iso = (value: Date | string) => new Date(value).toISOString();
function toFlow(row: FlowRow): ProjectCreationFlow {
  const selected =
    row.selected_template !== null &&
    typeof row.selected_template === "object" &&
    !Array.isArray(row.selected_template)
      ? (row.selected_template as { publisherId: string; key: string; version: string })
      : null;
  return {
    id: row.id,
    stateToken: row.state_token,
    organizationId: row.organization_id,
    actorId: row.actor_id,
    authSessionId: row.auth_session_id,
    request: row.request,
    useExistingResources: row.use_existing_resources,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    revisionId: row.revision_id,
    revisionNumber: row.revision_number,
    revisionDigest: row.revision_digest,
    generationHash: row.generation_hash,
    rendering: row.rendering,
    selectedTemplate: selected,
    planBasisHash: row.plan_basis_hash,
    planHash: row.plan_hash,
    choices: Array.isArray(row.choices) ? row.choices : [],
    commitIdempotencyKey: row.commit_idempotency_key,
    projectId: row.project_id,
    errorCode: row.error_code,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

const PATCH_MAP: Readonly<Record<keyof ProjectCreationFlowPatch, string>> = {
  status: "status",
  revisionId: "revision_id",
  revisionNumber: "revision_number",
  revisionDigest: "revision_digest",
  generationHash: "generation_hash",
  rendering: "rendering",
  selectedTemplate: "selected_template",
  planBasisHash: "plan_basis_hash",
  planHash: "plan_hash",
  choices: "choices",
  errorCode: "error_code",
};
const JSON_PATCH = new Set(["selectedTemplate", "choices"]);

type TransactionalFlowStore = ProjectCreationFlowStore & {
  revalidateCommitFacts(client: PoolClient, input: CommitFactRevalidationInput): Promise<void>;
  completeCommit(
    client: PoolClient,
    input: CommitFactRevalidationInput,
    projectId: string,
  ): Promise<void>;
};

export function pgProjectCreationFlowStore(pool: Pool): TransactionalFlowStore {
  return {
    async createIdempotent(input: CreateProjectCreationFlowInput) {
      const row = await withTenantTransaction(pool, input.organizationId, async (client) => {
        const inserted = await client.query<FlowRow>(
          `INSERT INTO project_creations
             (id, organization_id, actor_id, auth_session_id, request, idempotency_key,
              status, commit_idempotency_key, use_existing_resources)
           VALUES ($1,$2,$3,$4,$5,$6,'described',$7,$8)
           ON CONFLICT (organization_id, actor_id, idempotency_key) DO NOTHING
           RETURNING ${COLUMNS}`,
          [
            input.id,
            input.organizationId,
            input.actorId,
            input.authSessionId,
            input.request,
            input.idempotencyKey,
            input.commitIdempotencyKey,
            input.useExistingResources,
          ],
        );
        if (inserted.rows[0] !== undefined)
          return { kind: "created" as const, flow: toFlow(inserted.rows[0]) };
        const existing = await client.query<FlowRow>(
          `SELECT ${COLUMNS} FROM project_creations
            WHERE organization_id=$1 AND actor_id=$2 AND idempotency_key=$3`,
          [input.organizationId, input.actorId, input.idempotencyKey],
        );
        if (existing.rows[0] === undefined)
          throw new ConflictError("Parcours de création introuvable après verrouillage");
        if (
          existing.rows[0].request !== input.request ||
          existing.rows[0].use_existing_resources !== input.useExistingResources
        )
          throw new ConflictError("Clé de parcours réutilisée avec une demande différente");
        return { kind: "existing" as const, flow: toFlow(existing.rows[0]) };
      });
      return row;
    },
    async get(organizationId, actorId, flowId) {
      const result = await tenantQuery<FlowRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM project_creations
          WHERE organization_id=$1 AND actor_id=$2 AND id=$3`,
        [organizationId, actorId, flowId],
      );
      return result.rows[0] === undefined ? null : toFlow(result.rows[0]);
    },
    async listPending(organizationId, actorId) {
      const result = await tenantQuery<FlowRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM project_creations
          WHERE organization_id=$1 AND actor_id=$2 AND project_id IS NULL
          ORDER BY updated_at DESC LIMIT 20`,
        [organizationId, actorId],
      );
      return result.rows.map(toFlow);
    },
    async update(organizationId, actorId, flowId, expectedState, patch, provenance) {
      const entries = Object.entries(patch).filter(([, value]) => value !== undefined) as [
        keyof ProjectCreationFlowPatch,
        unknown,
      ][];
      return withTenantTransaction(pool, organizationId, async (client) => {
        const sets = ["state_token=gen_random_uuid()", "updated_at=now()"];
        const values: unknown[] = [organizationId, actorId, flowId, expectedState];
        for (const [key, value] of entries) {
          const column = PATCH_MAP[key];
          if (!column) throw new ConflictError("Champ de parcours inconnu");
          values.push(
            JSON_PATCH.has(key) ? (value === null ? null : JSON.stringify(value)) : value,
          );
          sets.push(`${column}=$${values.length}${JSON_PATCH.has(key) ? "::jsonb" : ""}`);
        }
        const result = await client.query<FlowRow>(
          `UPDATE project_creations SET ${sets.join(", ")}
            WHERE organization_id=$1 AND actor_id=$2 AND id=$3 AND state_token=$4
              AND project_id IS NULL AND status NOT IN ('creating','created')
            RETURNING ${COLUMNS}`,
          values,
        );
        const row = result.rows[0];
        if (!row) throw new ConflictError("Parcours modifié. Rechargez avant de continuer.");
        if (provenance !== undefined) {
          if (!row.revision_id || !row.generation_hash || patch.status !== "composed")
            throw new ConflictError("Provenance de génération invalide");
          for (const resource of provenance) {
            await client.query(
              `INSERT INTO project_creation_reuse_provenance
                (id, organization_id, flow_id, actor_id, revision_id, generation_hash,
                 kind, resource_ref, alias, portable_ref, native_id, native_key, version,
                 fingerprint, intention)
                VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                ON CONFLICT (organization_id, flow_id, generation_hash, kind, resource_ref)
                DO NOTHING`,
              [
                organizationId,
                flowId,
                actorId,
                row.revision_id,
                row.generation_hash,
                resource.kind,
                resource.resourceRef,
                resource.alias,
                resource.portableRef,
                resource.nativeId,
                resource.nativeKey,
                resource.version,
                resource.fingerprint,
                resource.intention,
              ],
            );
          }
        }
        return toFlow(row);
      });
    },
    async revalidateCommitFacts(client: PoolClient, input: CommitFactRevalidationInput) {
      await client.query("SELECT set_config('app.organization_id', $1, true)", [
        input.organizationId,
      ]);
      const flow = await client.query(
        `SELECT id FROM project_creations
          WHERE organization_id=$1 AND actor_id=$2 AND id=$3
          AND state_token=$4 AND revision_id=$5 AND revision_number=$6
          AND revision_digest=$7 AND generation_hash=$8 AND plan_hash=$9
          AND plan_basis_hash=$10 AND commit_idempotency_key=$11
          AND status='plan_ready' AND project_id IS NULL
          FOR UPDATE`,
        [
          input.organizationId,
          input.actorId,
          input.flowId,
          input.stateToken,
          input.revisionId,
          input.revisionNumber,
          input.revisionDigest,
          input.generationHash,
          input.planHash,
          input.planBasisHash,
          input.commitIdempotencyKey,
        ],
      );
      if (flow.rowCount !== 1) throw new ConflictError("Parcours ou plan modifié avant commit");
      const revision = await client.query<{
        id: string;
        revision_number: number;
        canonical_digest: string;
        status: string;
      }>(
        `SELECT id, revision_number, canonical_digest, status FROM project_creation_revisions
          WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3
          ORDER BY revision_number DESC LIMIT 1 FOR SHARE`,
        [input.organizationId, input.actorId, input.flowId],
      );
      const current = revision.rows[0];
      if (
        !current ||
        current.id !== input.revisionId ||
        current.revision_number !== input.revisionNumber ||
        current.canonical_digest !== input.revisionDigest ||
        current.status !== "confirmed"
      )
        throw new ConflictError("Révision confirmée courante modifiée avant commit");
      const reused = await client.query<{
        kind: string;
        resource_ref: string;
        alias: string;
        portable_ref: string;
        native_id: string;
        native_key: string;
        version: number;
        fingerprint: string;
        intention: string;
        revision_id: string;
      }>(
        `SELECT kind, resource_ref, alias, portable_ref, native_id, native_key,
                version, fingerprint, intention, revision_id
           FROM project_creation_reuse_provenance
          WHERE organization_id=$1 AND actor_id=$2 AND flow_id=$3 AND generation_hash=$4`,
        [input.organizationId, input.actorId, input.flowId, input.generationHash],
      );
      const expected = new Map<string, CommitFactRevalidationInput["expectedResources"][number]>(
        input.expectedResources.map(
          (resource) => [`${resource.kind}:${resource.resourceRef}`, resource] as const,
        ),
      );
      if (expected.size !== input.expectedResources.length || reused.rows.length !== expected.size)
        throw new ConflictError("Provenance de réutilisation incomplète");
      for (const row of reused.rows) {
        const resource = expected.get(`${row.kind}:${row.resource_ref}`);
        if (
          !resource ||
          row.revision_id !== input.revisionId ||
          row.alias !== resource.alias ||
          row.portable_ref !== resource.portableRef ||
          row.native_id !== resource.nativeId ||
          row.native_key !== resource.nativeKey ||
          row.version !== resource.version ||
          row.fingerprint !== resource.fingerprint ||
          row.intention !== resource.intention
        )
          throw new ConflictError("Provenance de réutilisation modifiée");
        expected.delete(`${row.kind}:${row.resource_ref}`);
      }
      if (expected.size !== 0) throw new ConflictError("Provenance de réutilisation incomplète");
      for (const row of reused.rows) {
        if (row.kind !== "model" && row.kind !== "knowledge" && row.kind !== "media")
          throw new ConflictError("Provenance de réutilisation invalide");
        const native = await client.query<{
          id: string;
          organization_id: string;
          key: string;
          label: string;
          description: string;
          intent: string;
          fields: unknown;
          statuses: unknown;
          render_template: string;
          instructions: string;
          version: number;
          created_by: string | null;
          created_at: Date;
          updated_at: Date;
          is_default: boolean;
          locked: boolean;
          retrieval: unknown;
          scope_mode: string;
          chat_link_ids: string[] | null;
          default_scope_mode: string;
          default_chat_link_ids: string[] | null;
          ownership_policy: "shared" | "owner";
        }>(
          `SELECT id, organization_id, key, label, description, intent, fields, statuses,
                  render_template, instructions, version, created_by, created_at, updated_at,
                  is_default, locked, retrieval, scope_mode, chat_link_ids, default_scope_mode,
                  default_chat_link_ids, ownership_policy
             FROM fiche_collectes
            WHERE organization_id=$1 AND id=$2
            FOR SHARE`,
          [input.organizationId, row.native_id],
        );
        const nativeRow = native.rows[0];
        if (
          nativeRow === undefined ||
          nativeRow.key !== row.native_key ||
          nativeRow.version !== row.version
        )
          throw new ConflictError("Ressource réutilisée supprimée ou remplacée avant commit");
        const parsedStatuses = parseFicheStatuses(nativeRow.statuses);
        const entity: FicheCollecte = {
          id: nativeRow.id,
          organizationId: nativeRow.organization_id,
          key: nativeRow.key,
          label: nativeRow.label,
          description: nativeRow.description,
          intent: nativeRow.intent,
          fields: Array.isArray(nativeRow.fields)
            ? (nativeRow.fields as FicheCollecte["fields"])
            : [],
          statuses: parsedStatuses.ok ? parsedStatuses.value : [],
          renderTemplate: nativeRow.render_template,
          instructions: nativeRow.instructions,
          version: nativeRow.version,
          isDefault: nativeRow.is_default,
          locked: nativeRow.locked,
          ...(nativeRow.retrieval === null
            ? {}
            : { retrieval: nativeRow.retrieval as NonNullable<FicheCollecte["retrieval"]> }),
          ...(nativeRow.ownership_policy === "owner" ? { ownershipPolicy: "owner" as const } : {}),
          scopeMode: nativeRow.scope_mode === "restricted" ? "restricted" : "global",
          chatLinkIds: nativeRow.chat_link_ids ?? [],
          defaultScopeMode:
            nativeRow.default_scope_mode === "restricted"
              ? "restricted"
              : nativeRow.default_scope_mode === "none"
                ? "none"
                : "global",
          defaultChatLinkIds: nativeRow.default_chat_link_ids ?? [],
          createdBy: nativeRow.created_by,
          createdAt: new Date(nativeRow.created_at).toISOString(),
          updatedAt: new Date(nativeRow.updated_at).toISOString(),
        };
        if (reuseModelFingerprint(entity) !== row.fingerprint)
          throw new ConflictError("Ressource réutilisée modifiée avant commit");
      }
    },
    async completeCommit(client, input, projectId) {
      const completed = await client.query(
        `UPDATE project_creations SET project_id=$5, status='created',
                state_token=gen_random_uuid(), error_code=NULL, updated_at=now()
          WHERE organization_id=$1 AND actor_id=$2 AND id=$3 AND state_token=$4
            AND status='plan_ready' AND project_id IS NULL`,
        [input.organizationId, input.actorId, input.flowId, input.stateToken, projectId],
      );
      if (completed.rowCount !== 1) throw new ConflictError("Parcours modifié avant finalisation");
    },
  };
}
