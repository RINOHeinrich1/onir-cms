import type { Pool } from "pg";
import type {
  ActivityConversationRecord,
  ActivityLeadRecord,
  ActivityRepository,
} from "@/application/ports/activity-repository";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

function toStringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Adapter PostgreSQL du flux d'activité et du filigrane de lecture. */
export function pgActivityRepository(pool: Pool): ActivityRepository {
  return {
    async ensureLastReadAt(organizationId, userId): Promise<string> {
      const { rows } = await tenantQuery<{ last_read_at: Date }>(
        pool,
        organizationId,
        `INSERT INTO notification_states (organization_id, user_id, last_read_at)
         VALUES ($1, $2, now())
         ON CONFLICT (organization_id, user_id)
         DO UPDATE SET updated_at = notification_states.updated_at
         RETURNING last_read_at`,
        [organizationId, userId],
      );
      const row = rows[0];
      if (row === undefined) throw new Error("Échec de lecture du filigrane de notification");
      return row.last_read_at.toISOString();
    },

    async ensureAlertsReadAt(organizationId, userId): Promise<string | null> {
      const { rows } = await tenantQuery<{ alerts_read_at: Date | null }>(
        pool,
        organizationId,
        `SELECT alerts_read_at
           FROM notification_states
          WHERE organization_id = $1 AND user_id = $2`,
        [organizationId, userId],
      );
      const row = rows[0];
      return row?.alerts_read_at?.toISOString() ?? null;
    },

    async markRead(organizationId, userId): Promise<string> {
      const { rows } = await tenantQuery<{ last_read_at: Date }>(
        pool,
        organizationId,
        `INSERT INTO notification_states
           (organization_id, user_id, last_read_at, alerts_read_at)
         VALUES ($1, $2, now(), now())
         ON CONFLICT (organization_id, user_id)
         DO UPDATE SET
           last_read_at = GREATEST(notification_states.last_read_at, now()),
           alerts_read_at = GREATEST(COALESCE(notification_states.alerts_read_at, to_timestamp(0)), now()),
           updated_at = now()
         RETURNING last_read_at`,
        [organizationId, userId],
      );
      const row = rows[0];
      if (row === undefined) throw new Error("Échec de mise à jour du filigrane de notification");
      return row.last_read_at.toISOString();
    },

    async listLatestConversations(
      organizationId,
      allowedLinkIds,
      limit,
    ): Promise<ActivityConversationRecord[]> {
      const params: unknown[] = [organizationId, limit];
      let scopeClause = "";
      if (allowedLinkIds !== null) {
        params.push(allowedLinkIds);
        scopeClause = `AND cv.link_id = ANY($${params.length}::uuid[])`;
      }
      const { rows } = await tenantQuery<{
        id: string;
        created_at: Date;
        visitor_nom: string;
        visitor_email: string;
        link_label: string;
      }>(
        pool,
        organizationId,
        `SELECT cv.id, cv.created_at, cv.visitor_nom, cv.visitor_email, l.label AS link_label
           FROM conversations cv
           JOIN chat_links l
             ON l.id = cv.link_id AND l.organization_id = cv.organization_id
          WHERE cv.organization_id = $1
            ${scopeClause}
          ORDER BY cv.created_at DESC, cv.id DESC
          LIMIT $2`,
        params,
      );
      return rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        visitorNom: row.visitor_nom,
        visitorEmail: row.visitor_email,
        linkLabel: toStringValue(row.link_label),
      }));
    },

    async listLatestLeads(organizationId, limit): Promise<ActivityLeadRecord[]> {
      const { rows } = await tenantQuery<{
        id: string;
        created_at: Date;
        fiche_label: string;
        model_key: string | null;
        data: unknown;
        app_user_nom: string | null;
        app_user_prenom: string | null;
      }>(
        pool,
        organizationId,
        `SELECT f.id, f.created_at, COALESCE(f.definition->>'label', 'Fiche') AS fiche_label,
                COALESCE(
                  m.key,
                  (SELECT m2.key FROM fiche_collectes m2
                    WHERE m2.organization_id = f.organization_id
                      AND m2.key = f.definition->>'key'
                    LIMIT 1)
                ) AS model_key, f.data,
                p.nom AS app_user_nom, p.prenom AS app_user_prenom
           FROM fiches f
           LEFT JOIN fiche_collectes m
             ON m.id = f.fiche_collecte_id AND m.organization_id = f.organization_id
           LEFT JOIN app_users p
             ON p.id = f.app_user_id AND p.organization_id = f.organization_id
          WHERE f.organization_id = $1
          ORDER BY f.created_at DESC, f.id DESC
          LIMIT $2`,
        [organizationId, limit],
      );
      return rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        ficheLabel: row.fiche_label,
        modelKey: row.model_key,
        data: toRecord(row.data),
        appUserNom: row.app_user_nom,
        appUserPrenom: row.app_user_prenom,
      }));
    },

    async countConversationsSince(organizationId, since, allowedLinkIds): Promise<number> {
      const params: unknown[] = [organizationId, since];
      let scopeClause = "";
      if (allowedLinkIds !== null) {
        params.push(allowedLinkIds);
        scopeClause = `AND cv.link_id = ANY($${params.length}::uuid[])`;
      }
      const { rows } = await tenantQuery<{ count: number }>(
        pool,
        organizationId,
        `SELECT count(*)::int AS count
           FROM conversations cv
          WHERE cv.organization_id = $1
            AND cv.created_at > $2::timestamptz
            ${scopeClause}`,
        params,
      );
      return rows[0]?.count ?? 0;
    },

    async countLeadsSince(organizationId, since): Promise<number> {
      const { rows } = await tenantQuery<{ count: number }>(
        pool,
        organizationId,
        `SELECT count(*)::int AS count
           FROM fiches f
          WHERE f.organization_id = $1
            AND f.created_at > $2::timestamptz`,
        [organizationId, since],
      );
      return rows[0]?.count ?? 0;
    },
  };
}
