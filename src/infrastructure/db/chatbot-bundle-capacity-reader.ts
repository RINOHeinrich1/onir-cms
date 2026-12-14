import type { Pool } from "pg";
import type { AutomationInspectionReaders } from "@/application/use-cases/chatbot-bundle/inspect-webhooks-and-quotas";

/** Same count as the native SQL max_chatbots invariant, without locks or resets.
 * Bind to the preview's trusted read snapshot in B03.D. */
export function pgChatbotBundleCapacityReader(
  pool: Pick<Pool, "query">,
): AutomationInspectionReaders["chatbotCapacity"] {
  return {
    async read(organizationId) {
      const { rows } = await pool.query<{ max_chatbots: number | null; chatbots_count: number }>(
        `SELECT o.max_chatbots,
                (SELECT count(*)::int FROM chat_links l WHERE l.organization_id = o.id) AS chatbots_count
           FROM organizations o
          WHERE o.id = $1 AND o.suspended_at IS NULL`,
        [organizationId],
      );
      const row = rows[0];
      return row === undefined
        ? null
        : { maxChatbots: row.max_chatbots, chatbotsCount: row.chatbots_count };
    },
  };
}
