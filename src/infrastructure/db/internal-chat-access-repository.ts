import type { Pool } from "pg";
import type {
  InternalChatAccessGrant,
  InternalChatAccessRepository,
} from "@/application/ports/internal-chat-access-repository";
import { isRole } from "@/domain/entities/user";

type GrantRow = {
  user_id: string;
  email: string;
  name: string | null;
  role: string;
  actif: boolean;
  created_at: Date;
};

/** Adapter PostgreSQL des grants nominatifs d'assistant interne (ADR-0138). */
export function pgInternalChatAccessRepository(pool: Pool): InternalChatAccessRepository {
  return {
    async isGranted(organizationId, linkId, userId): Promise<boolean> {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM chat_link_internal_members
          WHERE organization_id = $1 AND link_id = $2 AND user_id = $3`,
        [organizationId, linkId, userId],
      );
      return (rowCount ?? 0) > 0;
    },

    async list(organizationId, linkId): Promise<InternalChatAccessGrant[]> {
      const { rows } = await pool.query<GrantRow>(
        `SELECT m.user_id, u.email, u.name, om.role, u.actif, m.created_at
           FROM chat_link_internal_members m
           JOIN users u ON u.id = m.user_id
           JOIN organization_members om
             ON om.organization_id = m.organization_id AND om.user_id = m.user_id
          WHERE m.organization_id = $1 AND m.link_id = $2
          ORDER BY COALESCE(NULLIF(trim(u.name), ''), u.email), u.email`,
        [organizationId, linkId],
      );
      return rows.flatMap((row) =>
        isRole(row.role)
          ? [
              {
                userId: row.user_id,
                email: row.email,
                name: row.name,
                role: row.role,
                actif: row.actif,
                createdAt: row.created_at.toISOString(),
              },
            ]
          : [],
      );
    },

    async replace(organizationId, linkId, userIds, createdBy): Promise<void> {
      const unique = [...new Set(userIds)];
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `DELETE FROM chat_link_internal_members
            WHERE organization_id = $1 AND link_id = $2`,
          [organizationId, linkId],
        );
        for (const userId of unique) {
          await client.query(
            `INSERT INTO chat_link_internal_members
               (organization_id, link_id, user_id, created_by)
             VALUES ($1, $2, $3, $4)`,
            [organizationId, linkId, userId, createdBy],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
