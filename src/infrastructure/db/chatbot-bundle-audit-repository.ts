import type { Pool } from "pg";
import type { ExportAudit } from "@/application/use-cases/chatbot-bundle/deliver-export";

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
