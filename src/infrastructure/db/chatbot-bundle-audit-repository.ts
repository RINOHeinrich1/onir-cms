import type { Pool } from "pg";
import type { ExportAudit } from "@/application/use-cases/chatbot-bundle/deliver-export";
import type { PreviewAudit } from "@/application/use-cases/chatbot-bundle/deliver-preview";

/** Append only, outside the read-only snapshot. Explicit columns only. */
export async function recordBundleExportAudit(
  db: Pick<Pool, "query">,
  event: ExportAudit,
): Promise<void> {
  await db.query(
    `INSERT INTO chatbot_bundle_audit
       (organization_id, actor_id, chat_link_id, correlation_id, operation, outcome, http_status,
        include_records, include_assets, include_record_assets, include_ai_preference,
        include_webhooks, record_count, asset_count)
     VALUES ($1, $2, $3, $4, 'export', $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      event.organizationId,
      event.actorId,
      event.linkId,
      event.correlationId,
      event.outcome,
      event.status,
      event.includeRecords,
      event.includeAssets,
      event.includeRecordAssets,
      event.includeAiPreference,
      event.includeWebhooks,
      event.recordCount,
      event.assetCount,
    ],
  );
}

/** Preview audit outside the read-only transaction; never persist the plan. */
export async function recordBundlePreviewAudit(
  db: Pick<Pool, "query">,
  event: PreviewAudit,
): Promise<void> {
  await db.query(
    `INSERT INTO chatbot_bundle_audit
       (organization_id, actor_id, chat_link_id, correlation_id, operation, outcome, http_status,
        include_records, include_assets, include_record_assets, include_ai_preference,
        include_webhooks, record_count, asset_count)
     VALUES ($1, $2, NULL, $3, 'preview', $4, $5, $6, false, false, false, false, $7, 0)`,
    [
      event.organizationId,
      event.actorId,
      event.correlationId,
      event.outcome,
      event.status,
      event.includeRecords,
      event.recordCount,
    ],
  );
}

export type ImportAudit = {
  organizationId: string;
  actorId: string;
  linkId: string | null;
  correlationId: string;
  outcome: "committed" | "replayed" | "denied" | "failed";
  status: number;
};

/** Import audit inside the commit transaction, or after a filtered refusal. */
export async function recordBundleImportAudit(
  db: Pick<Pool, "query">,
  event: ImportAudit,
): Promise<void> {
  await db.query(
    `INSERT INTO chatbot_bundle_audit
       (organization_id, actor_id, chat_link_id, correlation_id, operation, outcome, http_status,
        include_records, include_assets, include_record_assets, include_ai_preference,
        include_webhooks, record_count, asset_count)
     VALUES ($1, $2, $3, $4, 'import', $5, $6, false, false, false, false, false, 0, 0)`,
    [
      event.organizationId,
      event.actorId,
      event.linkId,
      event.correlationId,
      event.outcome,
      event.status,
    ],
  );
}
