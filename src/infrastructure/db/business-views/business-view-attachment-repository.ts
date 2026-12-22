import type { Pool } from "pg";
import type {
  BusinessViewAttachmentRepository,
  UpsertAttachmentInput,
} from "@/application/ports/business-view-attachment-repository";
import type {
  BusinessViewAttachment,
  BusinessViewSurface,
  TemplateBusinessViewBinding,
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
        `INSERT INTO business_view_attachments (id, organization_id, business_view_id, chat_link_id, enabled, surfaces, parameter_bindings, runtime_defaults, exposed_columns, cache_ttl_seconds, validated_contract_version, validated_contract_hash, validated_semantic_hash, created_by) VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6::text[], $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14) ON CONFLICT (organization_id, business_view_id, chat_link_id) DO UPDATE SET enabled = EXCLUDED.enabled, surfaces = EXCLUDED.surfaces, parameter_bindings = EXCLUDED.parameter_bindings, runtime_defaults = EXCLUDED.runtime_defaults, exposed_columns = EXCLUDED.exposed_columns, cache_ttl_seconds = EXCLUDED.cache_ttl_seconds, validated_contract_version = EXCLUDED.validated_contract_version, validated_contract_hash = EXCLUDED.validated_contract_hash, validated_semantic_hash = EXCLUDED.validated_semantic_hash, updated_at = now() RETURNING ${ATTACHMENT_COLUMNS}`,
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
      return toAttachment(rows[0]!);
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
        `SELECT ${BINDING_COLUMNS} FROM template_business_view_bindings WHERE organization_id = $1 AND template_version_id = $2 AND contract_key = $3 AND surface = $4 ORDER BY link_id NULLS LAST`,
        [organizationId, templateVersionId, contractKey, surface],
      );
      return rows.map(toBinding);
    },
  };
}
