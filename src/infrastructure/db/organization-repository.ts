import type { Pool } from "pg";
import type {
  CreateOrganizationInput,
  OrganizationRepository,
} from "@/application/ports/organization-repository";
import type { Organization } from "@/domain/entities/organization";
import { getPlatformPool } from "./pool";
import { provisionOrganizationDefaults } from "./tenant-provisioning";
import { tenantQuery } from "./tenant-transaction";

type Row = {
  id: string;
  name: string;
  suspended_at: Date | null;
  max_chatbots: number | null;
  limit_profile_id: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

const COLUMNS =
  "id, name, suspended_at, max_chatbots, limit_profile_id, created_by, created_at, updated_at";

function toEntity(row: Row): Organization {
  return {
    id: row.id,
    name: row.name,
    suspendedAt: row.suspended_at ? row.suspended_at.toISOString() : null,
    maxChatbots: row.max_chatbots,
    limitProfileId: row.limit_profile_id,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Adapter PostgreSQL du port `OrganizationRepository` (ADR-0025). */
export function pgOrganizationRepository(pool: Pool): OrganizationRepository {
  return {
    async create(input: CreateOrganizationInput): Promise<Organization> {
      const { rows } = await pool.query<Row>("SELECT * FROM auth_create_organization($1, $2)", [
        input.name,
        input.createdBy,
      ]);
      const row = rows[0];
      if (!row) throw new Error("Échec de création de l'organisation");
      return toEntity(row);
    },

    async findById(id): Promise<Organization | null> {
      const { rows } = await pool.query<Row>("SELECT * FROM auth_find_organization_by_id($1)", [
        id,
      ]);
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async findByName(name): Promise<Organization | null> {
      const { rows } = await pool.query<Row>("SELECT * FROM auth_find_organization_by_name($1)", [
        name,
      ]);
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async listAll(): Promise<Organization[]> {
      const platform = getPlatformPool();
      try {
        const { rows } = await platform.query<Row>(
          `SELECT ${COLUMNS} FROM organizations ORDER BY lower(name)`,
        );
        return rows.map(toEntity);
      } finally {
        await platform.end();
      }
    },

    async listForUser(userId): Promise<Organization[]> {
      const { rows } = await pool.query<Row>("SELECT * FROM auth_list_organizations_for_user($1)", [
        userId,
      ]);
      return rows.map(toEntity);
    },

    async rename(id, name): Promise<Organization | null> {
      const { rows } = await tenantQuery<Row>(
        pool,
        id,
        `UPDATE organizations SET name = $1, updated_at = now() WHERE id = $2 RETURNING ${COLUMNS}`,
        [name, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async setSuspended(id, suspended): Promise<Organization | null> {
      const { rows } = await tenantQuery<Row>(
        pool,
        id,
        `UPDATE organizations
            SET suspended_at = CASE WHEN $1 THEN now() ELSE NULL END, updated_at = now()
          WHERE id = $2 RETURNING ${COLUMNS}`,
        [suspended, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async provisionDefaults(organizationId): Promise<void> {
      await provisionOrganizationDefaults(pool, organizationId);
    },
  };
}
