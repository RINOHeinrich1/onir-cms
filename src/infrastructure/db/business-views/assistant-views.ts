import type { Pool } from "pg";
import { assistantViews } from "@/application/use-cases/business-views/assistant-views";
import { loadBusinessViewCatalog } from "@/application/use-cases/business-views/catalog-loader";
import { tenantQuery } from "../tenant-transaction";
import { pgBusinessViewAttachmentRepository } from "./business-view-attachment-repository";
import { pgBusinessViewRepository } from "./business-view-repository";
import { pgBusinessViewExecutor } from "./readonly-executor";

export function pgAssistantViews(pool: Pool) {
  return assistantViews({
    attachments: pgBusinessViewAttachmentRepository(pool),
    views: pgBusinessViewRepository(pool),
    executor: pgBusinessViewExecutor(pool),
    catalog: async (org, scope) => (await loadBusinessViewCatalog(pool, org, scope)).catalog,
    async audit(e) {
      await tenantQuery(
        pool,
        e.organizationId,
        `INSERT INTO runtime_business_view_audits
          (organization_id, attachment_id, business_view_id, chat_link_id, surface, event_type,
           error_code, row_count, duration_ms)
         VALUES ($1,$2,$3,$4,'chat',$5,$6,$7,$8)`,
        [
          e.organizationId,
          e.attachmentId,
          e.viewId,
          e.linkId,
          e.error ? "denied" : "executed",
          e.error,
          e.count,
          e.duration,
        ],
      );
    },
  });
}
