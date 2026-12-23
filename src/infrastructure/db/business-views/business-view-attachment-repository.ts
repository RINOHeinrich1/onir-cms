import type { Pool, PoolClient } from "pg";
import { ValidationError } from "@/application/errors";
import type {
  BusinessViewAttachmentRepository,
  ProjectBusinessViewDto,
  PublishTemplateBindingInput,
  UpsertAttachmentInput,
} from "@/application/ports/business-view-attachment-repository";
import {
  type BusinessViewAttachment,
  type BusinessViewSurface,
  type TemplateBusinessViewBinding,
  validateAttachmentContract,
} from "@/domain/business-views/runtime-attachment";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

type AttachmentRow = {
  id: string;
  organization_id: string;
  business_view_id: string;
  chat_link_id: string;
  enabled: boolean;
  surfaces: string[];
  parameter_bindings: unknown;
  runtime_defaults: unknown;
  exposed_columns: unknown;
  cache_ttl_seconds: number;
  validated_contract_version: number;
  validated_contract_hash: string;
  validated_semantic_hash: string;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};
type BindingRow = {
  id: string;
  organization_id: string;
  template_version_id: string;
  contract_key: string;
  link_id: string | null;
  surface: string;
  attachment_id: string;
  validated_contract_version: number;
  validated_contract_hash: string;
  validated_semantic_hash: string;
  published_at: Date | string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};
const ATTACHMENT_COLUMNS =
  "id, organization_id, business_view_id, chat_link_id, enabled, surfaces, parameter_bindings, runtime_defaults, exposed_columns, cache_ttl_seconds, validated_contract_version, validated_contract_hash, validated_semantic_hash, created_by, created_at, updated_at";
const BINDING_COLUMNS =
  "id, organization_id, template_version_id, contract_key, link_id, surface, attachment_id, validated_contract_version, validated_contract_hash, validated_semantic_hash, published_at, created_by, created_at, updated_at";
function iso(v: Date | string | null): string | null {
  return v === null ? null : new Date(v).toISOString();
}
function obj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function toAttachment(row: AttachmentRow): BusinessViewAttachment {
  return {
    id: row.id,
    organizationId: row.organization_id,
    businessViewId: row.business_view_id,
    chatLinkId: row.chat_link_id,
    enabled: row.enabled,
    surfaces: row.surfaces as BusinessViewSurface[],
    parameterBindings: arr(row.parameter_bindings) as BusinessViewAttachment["parameterBindings"],
    runtimeDefaults: obj(row.runtime_defaults),
    exposedColumns: arr(row.exposed_columns).map(String),
    cacheTtlSeconds: row.cache_ttl_seconds,
    validatedContractVersion: row.validated_contract_version,
    validatedContractHash: row.validated_contract_hash,
    validatedSemanticHash: row.validated_semantic_hash,
    createdBy: row.created_by,
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}
function toBinding(row: BindingRow): TemplateBusinessViewBinding {
  return {
    id: row.id,
    organizationId: row.organization_id,
    templateVersionId: row.template_version_id,
    contractKey: row.contract_key,
    linkId: row.link_id,
    surface: row.surface as BusinessViewSurface,
    attachmentId: row.attachment_id,
    validatedContractVersion: row.validated_contract_version,
    validatedContractHash: row.validated_contract_hash,
    validatedSemanticHash: row.validated_semantic_hash,
    publishedAt: iso(row.published_at),
    createdBy: row.created_by,
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}
type ReadableRow = AttachmentRow & {
  view_title: string;
  view_question: string;
  project_name: string;
  view_version: number | null;
  view_contract_hash: string | null;
  view_semantic_hash: string | null;
};
function toReadable(row: ReadableRow): ProjectBusinessViewDto {
  const view = {
    version: row.view_version ?? 1,
    contractHash: row.view_contract_hash ?? "",
    semanticHash: row.view_semantic_hash ?? "",
  };
  const compatibility = validateAttachmentContract(toAttachment(row), view);
  return {
    id: row.id,
    projectId: row.chat_link_id,
    projectName: row.project_name,
    viewId: row.business_view_id,
    viewTitle: row.view_title,
    viewQuestion: row.view_question,
    surfaces: row.surfaces as BusinessViewSurface[],
    enabled: row.enabled,
    exposedColumnsCount: Array.isArray(row.exposed_columns) ? row.exposed_columns.length : 0,
    exposedColumns: arr(row.exposed_columns).map(String),
    parameterCount: arr(row.parameter_bindings).length,
    parameterBindings: arr(row.parameter_bindings) as { parameter: string; source: string }[],
    runtimeDefaults: obj(row.runtime_defaults),
    contractVersion: view.version,
    contractStatus: compatibility.status,
    cacheTtlSeconds: row.cache_ttl_seconds,
    updatedAt: iso(row.updated_at) ?? "",
  };
}
export function pgBusinessViewAttachmentRepository(pool: Pool): BusinessViewAttachmentRepository {
  return {
    async findForRuntime(organizationId, attachmentId, chatLinkId, surface) {
      const { rows } = await tenantQuery<AttachmentRow>(
        pool,
        organizationId,
        `SELECT ${ATTACHMENT_COLUMNS} FROM business_view_attachments WHERE organization_id = $1 AND id = $2 AND chat_link_id = $3 AND enabled = true AND $4 = ANY(surfaces)`,
        [organizationId, attachmentId, chatLinkId, surface],
      );
      return rows[0] === undefined ? null : toAttachment(rows[0]);
    },
    async listForView(organizationId, businessViewId) {
      const { rows } = await tenantQuery<AttachmentRow>(
        pool,
        organizationId,
        `SELECT ${ATTACHMENT_COLUMNS} FROM business_view_attachments WHERE organization_id = $1 AND business_view_id = $2 ORDER BY updated_at DESC`,
        [organizationId, businessViewId],
      );
      return rows.map(toAttachment);
    },
    async listForProject(organizationId, chatLinkId) {
      const { rows } = await tenantQuery<AttachmentRow>(
        pool,
        organizationId,
        `SELECT ${ATTACHMENT_COLUMNS} FROM business_view_attachments WHERE organization_id = $1 AND chat_link_id = $2 ORDER BY updated_at DESC`,
        [organizationId, chatLinkId],
      );
      return rows.map(toAttachment);
    },
    async upsert(input: UpsertAttachmentInput) {
      const { rows } = await tenantQuery<AttachmentRow>(
        pool,
        input.organizationId,
        `INSERT INTO business_view_attachments (id, organization_id, business_view_id, chat_link_id, enabled, surfaces, parameter_bindings, runtime_defaults, exposed_columns, cache_ttl_seconds, validated_contract_version, validated_contract_hash, validated_semantic_hash, created_by) VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6::text[], $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14) ON CONFLICT (organization_id, business_view_id, chat_link_id) DO UPDATE SET enabled = EXCLUDED.enabled, surfaces = EXCLUDED.surfaces, parameter_bindings = EXCLUDED.parameter_bindings, runtime_defaults = EXCLUDED.runtime_defaults, exposed_columns = EXCLUDED.exposed_columns, cache_ttl_seconds = EXCLUDED.cache_ttl_seconds, validated_contract_version = EXCLUDED.validated_contract_version, validated_contract_hash = EXCLUDED.validated_contract_hash, validated_semantic_hash = EXCLUDED.validated_semantic_hash, updated_at = now()
          WHERE business_view_attachments.id = $1::uuid
          RETURNING ${ATTACHMENT_COLUMNS}`,
        [
          input.id ?? null,
          input.organizationId,
          input.businessViewId,
          input.chatLinkId,
          input.enabled,
          input.surfaces,
          JSON.stringify(input.parameterBindings),
          JSON.stringify(input.runtimeDefaults),
          JSON.stringify(input.exposedColumns),
          input.cacheTtlSeconds,
          input.validatedContractVersion,
          input.validatedContractHash,
          input.validatedSemanticHash,
          input.createdBy ?? null,
        ],
      );
      if (!rows[0])
        throw new ValidationError("Attachement déjà présent. Utilisez la modification explicite.");
      return toAttachment(rows[0]);
    },
    async setEnabled(organizationId, attachmentId, enabled) {
      const { rows } = await tenantQuery<AttachmentRow>(
        pool,
        organizationId,
        `UPDATE business_view_attachments SET enabled = $3, updated_at = now() WHERE organization_id = $1 AND id = $2 RETURNING ${ATTACHMENT_COLUMNS}`,
        [organizationId, attachmentId, enabled],
      );
      return rows[0] === undefined ? null : toAttachment(rows[0]);
    },
    async listTemplateBindings(organizationId, templateVersionId, contractKey, surface) {
      const { rows } = await tenantQuery<BindingRow>(
        pool,
        organizationId,
        `SELECT ${BINDING_COLUMNS} FROM template_business_view_bindings WHERE organization_id = $1 AND template_version_id = $2 AND contract_key = $3 AND surface = $4 AND published_at IS NOT NULL ORDER BY link_id NULLS LAST`,
        [organizationId, templateVersionId, contractKey, surface],
      );
      return rows.map(toBinding);
    },
    async listViewAttachmentsReadable(organizationId, businessViewId) {
      const { rows } = await tenantQuery<ReadableRow>(
        pool,
        organizationId,
        `SELECT a.*, v.title AS view_title, v.question AS view_question, v.parameter_contract_version AS view_version, v.parameter_contract_hash AS view_contract_hash, v.parameter_semantic_hash AS view_semantic_hash, l.label AS project_name FROM business_view_attachments a JOIN business_views v ON v.id = a.business_view_id JOIN chat_links l ON l.id = a.chat_link_id WHERE a.organization_id = $1 AND a.business_view_id = $2 ORDER BY a.updated_at DESC`,
        [organizationId, businessViewId],
      );
      return rows.map((row) => toReadable(row));
    },
    async findAttachmentById(organizationId, attachmentId) {
      const { rows } = await tenantQuery<AttachmentRow>(
        pool,
        organizationId,
        `SELECT ${ATTACHMENT_COLUMNS} FROM business_view_attachments WHERE organization_id = $1 AND id = $2`,
        [organizationId, attachmentId],
      );
      return rows[0] === undefined ? null : toAttachment(rows[0]);
    },
    async publishTemplateBinding(input: PublishTemplateBindingInput) {
      const { rows } = await tenantQuery<BindingRow>(
        pool,
        input.organizationId,
        `INSERT INTO template_business_view_bindings (organization_id, template_version_id, contract_key, link_id, surface, attachment_id, validated_contract_version, validated_contract_hash, validated_semantic_hash, published_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10) ON CONFLICT (template_version_id, contract_key, link_id, surface) DO UPDATE SET attachment_id = EXCLUDED.attachment_id, validated_contract_version = EXCLUDED.validated_contract_version, validated_contract_hash = EXCLUDED.validated_contract_hash, validated_semantic_hash = EXCLUDED.validated_semantic_hash, published_at = now(), updated_at = now() RETURNING ${BINDING_COLUMNS}`,
        [
          input.organizationId,
          input.templateVersionId,
          input.contractKey,
          input.linkId,
          input.surface,
          input.attachmentId,
          input.validatedContractVersion,
          input.validatedContractHash,
          input.validatedSemanticHash,
          input.createdBy ?? null,
        ],
      );
      const row = rows[0];
      if (!row) throw new Error("Binding publie introuvable");
      return toBinding(row);
    },
    async listProjectBusinessViewsReadable(organizationId, chatLinkId) {
      const { rows } = await tenantQuery<ReadableRow>(
        pool,
        organizationId,
        `SELECT a.*, v.title AS view_title, v.question AS view_question, v.parameter_contract_version AS view_version, v.parameter_contract_hash AS view_contract_hash, v.parameter_semantic_hash AS view_semantic_hash, l.label AS project_name FROM business_view_attachments a JOIN business_views v ON v.id = a.business_view_id JOIN chat_links l ON l.id = a.chat_link_id WHERE a.organization_id = $1 AND a.chat_link_id = $2 ORDER BY a.updated_at DESC`,
        [organizationId, chatLinkId],
      );
      return rows.map((row) => toReadable(row));
    },
  };
}

export async function lockAttachmentForViewInTransaction(
  client: PoolClient,
  organizationId: string,
  businessViewId: string,
  attachmentId: string,
): Promise<BusinessViewAttachment | null> {
  const { rows } = await client.query<AttachmentRow>(
    `SELECT ${ATTACHMENT_COLUMNS} FROM business_view_attachments
      WHERE organization_id = $1 AND business_view_id = $2 AND id = $3 FOR UPDATE`,
    [organizationId, businessViewId, attachmentId],
  );
  return rows[0] === undefined ? null : toAttachment(rows[0]);
}

export async function updateAttachmentConfigurationInTransaction(
  client: PoolClient,
  input: Pick<
    UpsertAttachmentInput,
    | "id"
    | "organizationId"
    | "enabled"
    | "surfaces"
    | "parameterBindings"
    | "runtimeDefaults"
    | "exposedColumns"
    | "cacheTtlSeconds"
  > & { id: string },
): Promise<BusinessViewAttachment | null> {
  const { rows } = await client.query<AttachmentRow>(
    `UPDATE business_view_attachments
        SET enabled = $3, surfaces = $4, parameter_bindings = $5::jsonb,
            runtime_defaults = $6::jsonb, exposed_columns = $7::jsonb,
            cache_ttl_seconds = $8, updated_at = now()
      WHERE organization_id = $1 AND id = $2
      RETURNING ${ATTACHMENT_COLUMNS}`,
    [
      input.organizationId,
      input.id,
      input.enabled,
      input.surfaces,
      JSON.stringify(input.parameterBindings),
      JSON.stringify(input.runtimeDefaults),
      JSON.stringify(input.exposedColumns),
      input.cacheTtlSeconds,
    ],
  );
  return rows[0] === undefined ? null : toAttachment(rows[0]);
}

export async function updateAttachmentValidationInTransaction(
  client: PoolClient,
  input: {
    organizationId: string;
    id: string;
    validatedContractVersion: number;
    validatedContractHash: string;
    validatedSemanticHash: string;
  },
): Promise<BusinessViewAttachment | null> {
  const { rows } = await client.query<AttachmentRow>(
    `UPDATE business_view_attachments
        SET validated_contract_version = $3, validated_contract_hash = $4,
            validated_semantic_hash = $5, updated_at = now()
      WHERE organization_id = $1 AND id = $2
      RETURNING ${ATTACHMENT_COLUMNS}`,
    [
      input.organizationId,
      input.id,
      input.validatedContractVersion,
      input.validatedContractHash,
      input.validatedSemanticHash,
    ],
  );
  return rows[0] === undefined ? null : toAttachment(rows[0]);
}

export async function setAttachmentEnabledForViewInTransaction(
  client: PoolClient,
  organizationId: string,
  businessViewId: string,
  attachmentId: string,
  enabled: boolean,
): Promise<BusinessViewAttachment | null> {
  const { rows } = await client.query<AttachmentRow>(
    `UPDATE business_view_attachments SET enabled = $4, updated_at = now()
      WHERE organization_id = $1 AND business_view_id = $2 AND id = $3
      RETURNING ${ATTACHMENT_COLUMNS}`,
    [organizationId, businessViewId, attachmentId, enabled],
  );
  return rows[0] === undefined ? null : toAttachment(rows[0]);
}

export async function insertRevalidationAuditInTransaction(
  client: PoolClient,
  input: {
    organizationId: string;
    attachmentId: string;
    businessViewId: string;
    chatLinkId: string;
    contractVersion: number;
    contractHash: string;
    createdBy: string | null;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO runtime_business_view_audits
       (organization_id, attachment_id, business_view_id, chat_link_id, event_type,
        contract_version, contract_hash, created_by, parameters_masked)
     VALUES ($1,$2,$3,$4,'revalidated',$5,$6,$7,'{}'::jsonb)`,
    [
      input.organizationId,
      input.attachmentId,
      input.businessViewId,
      input.chatLinkId,
      input.contractVersion,
      input.contractHash,
      input.createdBy,
    ],
  );
}
