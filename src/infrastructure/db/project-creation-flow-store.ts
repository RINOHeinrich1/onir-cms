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
  organization_id: string;
  actor_id: string;
  auth_session_id: string;
  request: string;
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
  "id, organization_id, actor_id, auth_session_id, request, idempotency_key, status, revision_id, revision_number, revision_digest, generation_hash, rendering, selected_template, plan_basis_hash, plan_hash, choices, commit_idempotency_key, project_id, error_code, created_at, updated_at";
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
    organizationId: row.organization_id,
    actorId: row.actor_id,
    authSessionId: row.auth_session_id,
    request: row.request,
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
  projectId: "project_id",
  errorCode: "error_code",
};
const JSON_PATCH = new Set(["selectedTemplate", "choices"]);

export function pgProjectCreationFlowStore(pool: Pool): ProjectCreationFlowStore {
  return {
    async createIdempotent(input: CreateProjectCreationFlowInput) {
      const row = await withTenantTransaction(pool, input.organizationId, async (client) => {
        const inserted = await client.query<FlowRow>(
          `INSERT INTO project_creations
             (id, organization_id, actor_id, auth_session_id, request, idempotency_key,
              status, commit_idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,'described',$7)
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
    async update(organizationId, actorId, flowId, patch) {
      const entries = Object.entries(patch).filter(([, value]) => value !== undefined) as [
        keyof ProjectCreationFlowPatch,
        unknown,
      ][];
      if (entries.length === 0) {
        const unchanged = await tenantQuery<FlowRow>(
          pool,
          organizationId,
          `SELECT ${COLUMNS} FROM project_creations WHERE organization_id=$1 AND actor_id=$2 AND id=$3`,
          [organizationId, actorId, flowId],
        );
        return unchanged.rows[0] === undefined ? null : toFlow(unchanged.rows[0]);
      }
      const sets: string[] = [];
      const values: unknown[] = [organizationId, actorId, flowId];
      for (const [key, value] of entries) {
        const column = PATCH_MAP[key];
        if (!column) throw new ConflictError("Champ de parcours inconnu");
        values.push(JSON_PATCH.has(key) ? (value === null ? null : JSON.stringify(value)) : value);
        sets.push(`${column}=$${values.length}${JSON_PATCH.has(key) ? "::jsonb" : ""}`);
      }
      const result = await tenantQuery<FlowRow>(
        pool,
        organizationId,
        `UPDATE project_creations SET ${sets.join(", ")}, updated_at=now()
          WHERE organization_id=$1 AND actor_id=$2 AND id=$3
          RETURNING ${COLUMNS}`,
        values,
      );
      return result.rows[0] === undefined ? null : toFlow(result.rows[0]);
    },
    async saveReuseProvenance(
      organizationId,
      actorId,
      flowId,
      revisionId,
      generationHash,
      resources,
    ) {
      await withTenantTransaction(pool, organizationId, async (client) => {
        for (const resource of resources) {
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
              revisionId,
              generationHash,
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
      });
    },
    async revalidateCommitFacts(client: PoolClient, input: CommitFactRevalidationInput) {
      await client.query("SELECT set_config('app.organization_id', $1, true)", [
        input.organizationId,
      ]);
      const flow = await client.query<{
        revision_id: string | null;
        revision_number: number | null;
        revision_digest: string | null;
        generation_hash: string | null;
        project_id: string | null;
      }>(
        `SELECT revision_id, revision_number, revision_digest, generation_hash, project_id
           FROM project_creations
          WHERE organization_id=$1 AND actor_id=$2 AND id=$3`,
        [input.organizationId, input.actorId, input.flowId],
      );
      const current = flow.rows[0];
      if (
        current === undefined ||
        current.revision_id !== input.revisionId ||
        current.revision_number !== input.revisionNumber ||
        current.revision_digest !== input.revisionDigest ||
        current.generation_hash !== input.generationHash ||
        current.project_id !== null
      )
        throw new ConflictError("Parcours de création modifié avant commit");
      const revision = await client.query(
        `SELECT 1 FROM project_creation_revisions
          WHERE organization_id=$1 AND actor_id=$2 AND session_id=$3 AND id=$4
            AND revision_number=$5 AND canonical_digest=$6 AND status='confirmed'`,
        [
          input.organizationId,
          input.actorId,
          input.flowId,
          input.revisionId,
          input.revisionNumber,
          input.revisionDigest,
        ],
      );
      if (revision.rowCount !== 1)
        throw new ConflictError("Révision confirmée courante modifiée avant commit");
      const reused = await client.query<{
        kind: string;
        resource_ref: string;
        native_id: string;
        native_key: string;
        version: number;
        fingerprint: string;
      }>(
        `SELECT kind, resource_ref, native_id, native_key, version, fingerprint
           FROM project_creation_reuse_provenance
          WHERE organization_id=$1 AND flow_id=$2 AND generation_hash=$3`,
        [input.organizationId, input.flowId, input.generationHash],
      );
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
  };
}
