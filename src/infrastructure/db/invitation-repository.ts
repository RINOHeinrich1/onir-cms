import type { Pool } from "pg";
import type {
  AcceptInvitationInput,
  AcceptInvitationResult,
  CreateInvitationInput,
  InvitationRecord,
  InvitationRepository,
} from "@/application/ports/invitation-repository";
import type { OrganizationProvisioning } from "@/domain/entities/organization-provisioning";
import { normalizeEmail, parseRole, type Role } from "@/domain/entities/user";
import { hashPassword, verifyPassword } from "@/domain/password";
import { decryptLinkToken } from "@/lib/link-crypto";
import { applyLimitProfileWithClient, loadLimitProfileWithClient } from "./limit-profile-sync";
import { getPlatformPool } from "./pool";
import { provisionInvitationAiWithClient } from "./tenant-ai-provisioning";
import { provisionOrganizationDefaultsWithClient } from "./tenant-provisioning";
import { tenantQuery } from "./tenant-transaction";

type InvitationRow = {
  id: string;
  token_hash: string;
  token_enc: string;
  organization_id: string | null;
  limit_profile_id: string | null;
  role: string;
  invited_by: string;
  expires_at: Date;
  accepted_at: Date | null;
  accepted_by: string | null;
  accepted_email: string | null;
  accepted_name: string | null;
  revoked_at: Date | null;
  created_at: Date;
  provisioning: unknown;
  organization_name: string | null;
  invited_by_email: string;
};

type UserRow = {
  id: string;
  password_hash: string;
  role: string;
  is_super_admin: boolean;
  must_change_password: boolean;
  actif: boolean;
  name: string | null;
};

const INVITATION_COLUMNS = `
  i.id, i.token_hash, i.token_enc, i.organization_id, i.limit_profile_id, i.role, i.invited_by,
  i.expires_at, i.accepted_at, i.accepted_by, i.accepted_email, i.accepted_name,
  i.revoked_at, i.created_at, i.provisioning,
  o.name AS organization_name,
  u.email AS invited_by_email`;

function decryptToken(tokenEnc: string): string | null {
  try {
    return decryptLinkToken(tokenEnc);
  } catch {
    return null;
  }
}

function toRecord(row: InvitationRow): InvitationRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    role: parseRole(row.role),
    invitedBy: row.invited_by,
    expiresAt: row.expires_at.toISOString(),
    acceptedAt: row.accepted_at ? row.accepted_at.toISOString() : null,
    acceptedBy: row.accepted_by,
    acceptedEmail: row.accepted_email,
    acceptedName: row.accepted_name,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    organizationName: row.organization_name,
    limitProfileId: row.limit_profile_id,
    provisioning:
      row.provisioning === null || row.provisioning === undefined
        ? null
        : (row.provisioning as OrganizationProvisioning),
    invitedByEmail: row.invited_by_email,
    token: decryptToken(row.token_enc),
  };
}

function personalOrganizationBaseName(name: string): string {
  const trimmed = name.trim();
  return trimmed === "" ? "Nouvelle organisation" : trimmed.slice(0, 120);
}

export function pgInvitationRepository(pool: Pool): InvitationRepository {
  return {
    async create(input: CreateInvitationInput): Promise<InvitationRecord> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO organization_invitations
           (token_hash, token_enc, organization_id, limit_profile_id, role, invited_by, expires_at, provisioning)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          input.tokenHash,
          input.tokenEnc,
          input.organizationId,
          input.limitProfileId ?? null,
          input.role,
          input.invitedBy,
          input.expiresAt,
          input.provisioning === undefined || input.provisioning === null
            ? null
            : JSON.stringify(input.provisioning),
        ],
      );
      const created = rows[0];
      if (created === undefined) throw new Error("Échec de création de l'invitation");
      const record = await this.findById(created.id);
      if (record === null) throw new Error("Invitation introuvable après création");
      return record;
    },

    async findById(id: string): Promise<InvitationRecord | null> {
      const { rows } = await pool.query<InvitationRow>(
        `SELECT ${INVITATION_COLUMNS}
           FROM organization_invitations i
           LEFT JOIN organizations o ON o.id = i.organization_id
           JOIN users u ON u.id = i.invited_by
          WHERE i.id = $1`,
        [id],
      );
      const row = rows[0];
      return row ? toRecord(row) : null;
    },

    async findByTokenHash(tokenHash: string): Promise<InvitationRecord | null> {
      const { rows } = await pool.query<InvitationRow>(
        "SELECT * FROM auth_find_invitation_by_token_hash($1)",
        [tokenHash],
      );
      const row = rows[0];
      return row ? toRecord(row) : null;
    },

    async listForOrganization(organizationId: string): Promise<InvitationRecord[]> {
      const { rows } = await tenantQuery<InvitationRow>(
        pool,
        organizationId,
        `SELECT ${INVITATION_COLUMNS}
           FROM organization_invitations i
           LEFT JOIN organizations o ON o.id = i.organization_id
           JOIN users u ON u.id = i.invited_by
          WHERE i.organization_id = $1 ORDER BY i.created_at DESC`,
        [organizationId],
      );
      return rows.map(toRecord);
    },

    async listAll(): Promise<InvitationRecord[]> {
      const platform = getPlatformPool();
      try {
        const { rows } = await platform.query<InvitationRow>(
          `SELECT ${INVITATION_COLUMNS}
             FROM organization_invitations i
             LEFT JOIN organizations o ON o.id = i.organization_id
             JOIN users u ON u.id = i.invited_by ORDER BY i.created_at DESC`,
        );
        return rows.map(toRecord);
      } finally {
        await platform.end();
      }
    },

    async revoke(id: string): Promise<boolean> {
      const { rows: orgRows } = await pool.query<{ organization_id: string | null }>(
        "SELECT organization_id FROM auth_find_invitation_by_id($1)",
        [id],
      );
      const orgId = orgRows[0]?.organization_id ?? null;
      if (orgId === null) return false;
      const result = await tenantQuery(
        pool,
        orgId,
        `UPDATE organization_invitations SET revoked_at = now()
          WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [id],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async accept(input: AcceptInvitationInput): Promise<AcceptInvitationResult> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const invitationRows = await client.query<InvitationRow>(
          "SELECT * FROM auth_lock_invitation_by_token_hash($1)",
          [input.tokenHash],
        );
        const invitation = invitationRows.rows[0];
        if (invitation === undefined) {
          await client.query("ROLLBACK");
          return { ok: false, reason: "invalid" };
        }
        if (invitation.accepted_at !== null) {
          await client.query("ROLLBACK");
          return { ok: false, reason: "already_accepted" };
        }
        if (invitation.revoked_at !== null) {
          await client.query("ROLLBACK");
          return { ok: false, reason: "revoked" };
        }
        if (invitation.expires_at.getTime() <= Date.now()) {
          await client.query("ROLLBACK");
          return { ok: false, reason: "expired" };
        }

        const email = normalizeEmail(input.email);
        const existing = await client.query<UserRow>(
          "SELECT * FROM auth_find_user_for_update_by_email($1)",
          [email],
        );
        let userId: string;
        let mustChangePassword = false;

        const found = existing.rows[0];
        if (found !== undefined) {
          if (!verifyPassword(input.password, found.password_hash)) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "invalid_credentials" };
          }
          if (!found.actif) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "inactive" };
          }
          userId = found.id;
          mustChangePassword = found.must_change_password;
          if (found.name === null && input.name.trim() !== "") {
            await client.query("SELECT auth_update_user_name($1, $2)", [
              found.id,
              input.name.trim(),
            ]);
          }
        } else {
          const created = await client.query<{ id: string }>(
            "SELECT id FROM auth_create_user($1, $2, $3, $4, false, false, true)",
            [email, input.name.trim(), hashPassword(input.password), invitation.role],
          );
          const row = created.rows[0];
          if (row === undefined) throw new Error("Échec de création du compte");
          userId = row.id;
        }

        let organizationId: string;
        let organizationName: string;
        let effectiveRole: Role;

        if (invitation.organization_id === null) {
          const organizationRows = await client.query<{ id: string; name: string }>(
            "SELECT * FROM auth_create_personal_organization($1, $2)",
            [personalOrganizationBaseName(input.name), userId],
          );
          const organization = organizationRows.rows[0];
          if (organization === undefined)
            throw new Error("Échec de création de l'organisation personnelle");
          organizationId = organization.id;
          organizationName = organization.name;
          effectiveRole = "admin";
        } else {
          const organizationRows = await client.query<{
            id: string;
            name: string;
            suspended_at: Date | null;
          }>("SELECT * FROM auth_find_organization_for_update_by_id($1)", [
            invitation.organization_id,
          ]);
          const organization = organizationRows.rows[0];
          if (organization === undefined) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "invalid" };
          }
          if (organization.suspended_at !== null) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "organization_suspended" };
          }
          const member = await client.query<{ exists: boolean }>(
            "SELECT auth_check_membership_exists($1, $2) AS exists",
            [organization.id, userId],
          );
          if (member.rows[0]?.exists === true) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "already_member" };
          }
          organizationId = organization.id;
          organizationName = organization.name;
          effectiveRole = parseRole(invitation.role);
        }

        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await client.query("SELECT auth_insert_membership($1, $2, $3, $4)", [
          organizationId,
          userId,
          effectiveRole,
          invitation.invited_by,
        ]);

        if (invitation.organization_id === null) {
          await provisionOrganizationDefaultsWithClient(client, organizationId);
          if (invitation.limit_profile_id !== null) {
            const profile = await loadLimitProfileWithClient(client, invitation.limit_profile_id);
            if (profile === null) throw new Error("Profil de limites introuvable");
            await applyLimitProfileWithClient(
              client,
              organizationId,
              profile,
              invitation.invited_by,
            );
          } else {
            await provisionInvitationAiWithClient(
              client,
              organizationId,
              invitation.provisioning === null || invitation.provisioning === undefined
                ? null
                : (invitation.provisioning as OrganizationProvisioning),
              invitation.invited_by,
            );
          }
        }

        await client.query("SELECT auth_update_user_role_and_org($1, $2, $3)", [
          userId,
          effectiveRole,
          organizationId,
        ]);

        await client.query("SELECT auth_mark_invitation_accepted($1, $2, $3, $4)", [
          invitation.id,
          userId,
          email,
          input.name.trim(),
        ]);

        await client.query("COMMIT");
        return {
          ok: true,
          invitationId: invitation.id,
          userId,
          organizationId,
          organizationName,
          role: effectiveRole,
          mustChangePassword,
        };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
