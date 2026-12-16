import type { Pool } from "pg";
import type {
  AppUserRepository,
  CreateAppUserInput,
  UpdateAppUserInput,
} from "@/application/ports/app-user-repository";
import {
  type AppUser,
  type AppUserOriginFilter,
  parseNatureAppUser,
  parseOrigineAppUser,
} from "@/domain/entities/app-user";

type AppUserRow = {
  id: string;
  organization_id: string;
  nom: string;
  prenom: string;
  nature: string;
  email: string;
  activite: string;
  fonction: string;
  detail: string;
  origine: string;
  link_id: string;
  lien_label: string | null;
  profile_model_id: string | null;
  profile_model_version: number | null;
  profile_data: unknown;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

const COLUMNS =
  "p.id, p.organization_id, p.nom, p.prenom, p.nature, p.email, p.activite, p.fonction, p.detail, p.origine, p.link_id, p.created_by, p.created_at, p.updated_at, p.profile_model_id, p.profile_model_version, p.profile_data";

const RETURNING_COLUMNS =
  "id, organization_id, nom, prenom, nature, email, activite, fonction, detail, origine, link_id, created_by, created_at, updated_at, profile_model_id, profile_model_version, profile_data";

function toEntity(row: AppUserRow): AppUser {
  return {
    id: row.id,
    organizationId: row.organization_id,
    nom: row.nom,
    prenom: row.prenom,
    nature: parseNatureAppUser(row.nature),
    email: row.email,
    activite: row.activite,
    fonction: row.fonction,
    detail: row.detail,
    origine: parseOrigineAppUser(row.origine),
    lienId: row.link_id,
    lienLabel: row.lien_label ?? null,
    profileModelId: row.profile_model_id,
    profileModelVersion: row.profile_model_version,
    profileData:
      row.profile_data !== null &&
      typeof row.profile_data === "object" &&
      !Array.isArray(row.profile_data)
        ? (row.profile_data as Record<string, unknown>)
        : {},
    contactMissing: row.email.trim() === "",
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Adapter PostgreSQL du port `AppUserRepository` (B005, scopé ADR-0025). */
export function pgAppUserRepository(pool: Pool): AppUserRepository {
  return {
    async findByEmail(organizationId, linkId, email): Promise<AppUser | null> {
      const { rows } = await pool.query<AppUserRow>(
        `SELECT ${COLUMNS}, l.label AS lien_label
           FROM app_users p
           LEFT JOIN chat_links l ON l.id = p.link_id AND l.organization_id = p.organization_id
          WHERE p.organization_id = $1 AND p.link_id = $2 AND lower(p.email) = lower($3)
          LIMIT 1`,
        [organizationId, linkId, email],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async findById(organizationId, id): Promise<AppUser | null> {
      const { rows } = await pool.query<AppUserRow>(
        `SELECT ${COLUMNS}, l.label AS lien_label
           FROM app_users p
           LEFT JOIN chat_links l ON l.id = p.link_id AND l.organization_id = p.organization_id
          WHERE p.organization_id = $1 AND p.id = $2`,
        [organizationId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async findByIdForLink(organizationId, linkId, id): Promise<AppUser | null> {
      const { rows } = await pool.query<AppUserRow>(
        `SELECT ${COLUMNS}, l.label AS lien_label
           FROM app_users p
           LEFT JOIN chat_links l ON l.id = p.link_id AND l.organization_id = p.organization_id
          WHERE p.organization_id = $1 AND p.link_id = $2 AND p.id = $3`,
        [organizationId, linkId, id],
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async list(
      organizationId: string,
      linkIdOrFilter: string | AppUserOriginFilter | AppUserOriginFilter[] | null = null,
      filterArg: AppUserOriginFilter | AppUserOriginFilter[] | null = null,
    ): Promise<AppUser[]> {
      const scoped = typeof linkIdOrFilter === "string";
      const linkId = scoped ? linkIdOrFilter : null;
      const filter = scoped ? filterArg : linkIdOrFilter;
      const filters = filter === null ? [] : Array.isArray(filter) ? filter : [filter];
      const manual = filters.some((entry) => entry.kind === "manuel");
      const labels = filters
        .filter((entry): entry is { kind: "lien"; label: string } => entry.kind === "lien")
        .map((entry) => entry.label);
      const clauses: string[] = [];
      const params: unknown[] = [organizationId];
      let labelParam = 2;
      if (manual) clauses.push("p.origine = 'saisie'");
      if (labels.length > 0) {
        params.push(labels);
        labelParam = params.length;
        clauses.push(`p.origine = 'libre' AND l.label = ANY($${labelParam}::text[])`);
      }
      if (linkId !== null) {
        params.push(linkId);
        clauses.unshift(`p.link_id = $${params.length}`);
      }
      const clause = clauses.length === 0 ? "" : `AND (${clauses.join(" OR ")})`;
      const { rows } = await pool.query<AppUserRow>(
        `SELECT ${COLUMNS}, l.label AS lien_label
           FROM app_users p
           LEFT JOIN chat_links l ON l.id = p.link_id AND l.organization_id = p.organization_id
          WHERE p.organization_id = $1 ${clause}
          ORDER BY p.created_at DESC`,
        params,
      );
      return rows.map((row) => toEntity(row));
    },

    async listLegacy(
      organizationId: string,
      filter: AppUserOriginFilter | AppUserOriginFilter[] | null = null,
    ): Promise<AppUser[]> {
      const filters = filter === null ? [] : Array.isArray(filter) ? filter : [filter];
      const manual = filters.some((entry) => entry.kind === "manuel");
      const labels = filters
        .filter((entry): entry is { kind: "lien"; label: string } => entry.kind === "lien")
        .map((entry) => entry.label);
      const clauses: string[] = [];
      if (manual) clauses.push("p.origine = 'saisie'");
      if (labels.length > 0) clauses.push("p.origine = 'libre' AND l.label = ANY($2::text[])");
      const clause = clauses.length === 0 ? "" : `AND (${clauses.join(" OR ")})`;
      const params = labels.length > 0 ? [organizationId, labels] : [organizationId];
      const { rows } = await pool.query<AppUserRow>(
        `SELECT ${COLUMNS}, l.label AS lien_label
           FROM app_users p
           LEFT JOIN chat_links l ON l.id = p.link_id AND l.organization_id = p.organization_id
          WHERE p.organization_id = $1 ${clause}
          ORDER BY p.created_at DESC`,
        params,
      );
      return rows.map((row) => toEntity(row));
    },

    async listLinkLabels(organizationId): Promise<string[]> {
      const { rows } = await pool.query<{ label: string }>(
        `SELECT l.label
           FROM app_users p
           JOIN chat_links l ON l.id = p.link_id AND l.organization_id = p.organization_id
          WHERE p.organization_id = $1 AND p.origine = 'libre'
          GROUP BY l.label
          ORDER BY l.label`,
        [organizationId],
      );
      return rows.map((row) => row.label);
    },

    async create(organizationId, input: CreateAppUserInput): Promise<AppUser> {
      const { rows } = await pool.query<AppUserRow>(
        `INSERT INTO app_users (organization_id, nom, prenom, nature, email, activite, fonction, detail, created_by, origine, link_id, profile_model_id, profile_model_version, profile_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING ${RETURNING_COLUMNS}`,
        [
          organizationId,
          input.nom,
          input.prenom,
          input.nature,
          input.email,
          input.activite,
          input.fonction,
          input.detail,
          input.createdBy,
          input.origine ?? "saisie",
          input.lienId ?? null,
          input.profileModelId ?? null,
          input.profileModelVersion ?? null,
          JSON.stringify(input.profileData ?? {}),
        ],
      );
      const row = rows[0];
      if (!row) throw new Error("Échec de création de l’utilisateur");
      return toEntity(row);
    },

    async update(organizationId, id, patch: UpdateAppUserInput): Promise<AppUser | null> {
      const sets: string[] = [];
      const values: unknown[] = [];
      const push = (column: string, value: unknown): void => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };

      if (patch.nom !== undefined) push("nom", patch.nom);
      if (patch.prenom !== undefined) push("prenom", patch.prenom);
      if (patch.nature !== undefined) push("nature", patch.nature);
      if (patch.email !== undefined) push("email", patch.email);
      if (patch.activite !== undefined) push("activite", patch.activite);
      if (patch.fonction !== undefined) push("fonction", patch.fonction);
      if (patch.detail !== undefined) push("detail", patch.detail);
      if (patch.profileModelId !== undefined) push("profile_model_id", patch.profileModelId);
      if (patch.profileModelVersion !== undefined)
        push("profile_model_version", patch.profileModelVersion);
      if (patch.profileData !== undefined) push("profile_data", JSON.stringify(patch.profileData));

      if (sets.length === 0) {
        return this.findById(organizationId, id);
      }

      push("updated_at", new Date());
      values.push(organizationId, id);
      const { rows } = await pool.query<AppUserRow>(
        `UPDATE app_users SET ${sets.join(", ")}
          WHERE organization_id = $${values.length - 1} AND id = $${values.length}
          RETURNING ${RETURNING_COLUMNS}`,
        values,
      );
      const row = rows[0];
      return row ? toEntity(row) : null;
    },

    async delete(organizationId, id): Promise<boolean> {
      const result = await pool.query(
        "DELETE FROM app_users WHERE organization_id = $1 AND id = $2",
        [organizationId, id],
      );
      return (result.rowCount ?? 0) > 0;
    },
  };
}
