import type { Pool, PoolClient } from "pg";
import { ForbiddenError, ValidationError } from "@/application/errors";
import { withTenantTransaction } from "./tenant-transaction";
import type {
  AppUserAuthRepository,
  CreateAppUserAuthChallengeInput,
  CreateAppUserCredentialInput,
  CreateAppUserRegistrationInput,
  CreateAppUserSessionInput,
  UpdateAppUserRegistrationPatch,
} from "@/application/ports/app-user-auth-repository";
import type {
  AppUserAuthChallenge,
  AppUserAuthChallengePurpose,
  AppUserCredential,
  AppUserRegistration,
  AppUserRegistrationSource,
  AppUserSession,
} from "@/domain/entities/app-user-auth";

type CredentialRow = {
  app_user_id: string;
  organization_id: string;
  link_id: string;
  email_normalized: string;
  password_hash: string;
  credential_version: number;
  email_verified_at: Date | null;
  failed_attempts: number;
  locked_until: Date | null;
  created_at: Date;
  updated_at: Date;
};

type RegistrationRow = {
  id: string;
  organization_id: string;
  app_user_id: string;
  link_id: string;
  active: boolean;
  expires_at: Date | null;
  registered_at: Date;
  activated_at: Date | null;
  deactivated_at: Date | null;
  created_by: string | null;
  source: string;
};

type SessionRow = {
  credential_version: number;
  id: string;
  organization_id: string;
  app_user_id: string;
  link_id: string;
  token_hash: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  last_seen_at: Date | null;
  ip: string;
  user_agent: string;
};

type ChallengeRow = {
  credential_version: number | null;
  id: string;
  organization_id: string;
  app_user_id: string | null;
  link_id: string;
  purpose: string;
  email_normalized: string;
  code_hash: string;
  expires_at: Date;
  attempts: number;
  max_attempts: number;
  consumed_at: Date | null;
  ip: string;
  user_agent: string;
  created_at: Date;
};

const CREDENTIAL_COLUMNS =
  "app_user_id, organization_id, link_id, email_normalized, password_hash, credential_version, email_verified_at, failed_attempts, locked_until, created_at, updated_at";
const REGISTRATION_COLUMNS =
  "id, organization_id, app_user_id, link_id, active, expires_at, registered_at, activated_at, deactivated_at, created_by, source";
const SESSION_COLUMNS =
  "id, organization_id, app_user_id, link_id, token_hash, credential_version, created_at, expires_at, revoked_at, last_seen_at, ip, user_agent";
const CHALLENGE_COLUMNS =
  "id, organization_id, app_user_id, link_id, purpose, email_normalized, code_hash, credential_version, expires_at, attempts, max_attempts, consumed_at, ip, user_agent, created_at";

function toCredential(row: CredentialRow): AppUserCredential {
  return {
    appUserId: row.app_user_id,
    organizationId: row.organization_id,
    linkId: row.link_id,
    email: row.email_normalized,
    passwordHash: row.password_hash,
    credentialVersion: row.credential_version,
    emailVerifiedAt: row.email_verified_at?.toISOString() ?? null,
    failedAttempts: row.failed_attempts,
    lockedUntil: row.locked_until?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toRegistration(row: RegistrationRow): AppUserRegistration {
  return {
    id: row.id,
    organizationId: row.organization_id,
    appUserId: row.app_user_id,
    linkId: row.link_id,
    active: row.active,
    expiresAt: row.expires_at?.toISOString() ?? null,
    registeredAt: row.registered_at.toISOString(),
    activatedAt: row.activated_at?.toISOString() ?? null,
    deactivatedAt: row.deactivated_at?.toISOString() ?? null,
    createdBy: row.created_by,
    source: row.source as AppUserRegistrationSource,
  };
}

function toSession(row: SessionRow): AppUserSession {
  return {
    credentialVersion: row.credential_version,
    id: row.id,
    organizationId: row.organization_id,
    appUserId: row.app_user_id,
    linkId: row.link_id,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    revokedAt: row.revoked_at?.toISOString() ?? null,
    lastSeenAt: row.last_seen_at?.toISOString() ?? null,
    ip: row.ip,
    userAgent: row.user_agent,
  };
}

function toChallenge(row: ChallengeRow): AppUserAuthChallenge {
  return {
    credentialVersion: row.credential_version,
    id: row.id,
    organizationId: row.organization_id,
    appUserId: row.app_user_id,
    linkId: row.link_id,
    purpose: row.purpose as AppUserAuthChallengePurpose,
    email: row.email_normalized,
    codeHash: row.code_hash,
    expiresAt: row.expires_at.toISOString(),
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    consumedAt: row.consumed_at?.toISOString() ?? null,
    ip: row.ip,
    userAgent: row.user_agent,
    createdAt: row.created_at.toISOString(),
  };
}

/** Le verrou credential est pris avant session/challenge, dans le même ordre
 * que la rotation du mot de passe. Une version lue avant rotation ne suffit pas. */
async function lockCredentialVersion(
  client: PoolClient,
  scope: {organizationId: string; linkId: string; appUserId: string; credentialVersion: number},
  verified: boolean,
): Promise<void> {
  const values = [scope.organizationId, scope.linkId, scope.appUserId, scope.credentialVersion];
  const credential = await client.query(
    `SELECT 1 FROM app_user_credentials WHERE organization_id=$1 AND link_id=$2
      AND app_user_id=$3 AND credential_version=$4
      AND (email_verified_at IS NOT NULL)=$5 FOR SHARE`,
    [...values,verified],
  );
  if (credential.rowCount !== 1) throw new ForbiddenError("Authentification devenue obsolète. Reconnectez-vous.");
  if (!verified) return;
  const registration = await client.query(
    `SELECT 1 FROM app_user_registrations WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3
      AND active AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE`,
    values.slice(0,3),
  );
  if (registration.rowCount !== 1) throw new ForbiddenError("Inscription inactive ou expirée");
}

export function pgAppUserAuthRepository(pool: Pool): AppUserAuthRepository {
  return {
    async findCredentialsByEmail(organizationId, linkId, email) {
      const { rows } = await pool.query<CredentialRow>(
        `SELECT ${CREDENTIAL_COLUMNS} FROM app_user_credentials
          WHERE organization_id = $1 AND link_id = $2 AND email_normalized = $3`,
        [organizationId, linkId, email],
      );
      return rows[0] ? toCredential(rows[0]) : null;
    },
    async findCredentialsByUserId(organizationId, appUserId) {
      const { rows } = await pool.query<CredentialRow>(
        `SELECT ${CREDENTIAL_COLUMNS} FROM app_user_credentials
          WHERE organization_id = $1 AND app_user_id = $2`,
        [organizationId, appUserId],
      );
      return rows[0] ? toCredential(rows[0]) : null;
    },
    async createCredentials(input: CreateAppUserCredentialInput) {
      const { rows } = await pool.query<CredentialRow>(
        `INSERT INTO app_user_credentials (app_user_id, organization_id, link_id, email_normalized, password_hash)
         VALUES ($1, $2, $3, $4, $5) RETURNING ${CREDENTIAL_COLUMNS}`,
        [input.appUserId, input.organizationId, input.linkId, input.email, input.passwordHash],
      );
      return toCredential(rows[0] as CredentialRow);
    },
    async setEmailVerified(organizationId, appUserId, verifiedAt) {
      await pool.query(
        `UPDATE app_user_credentials SET email_verified_at = $3, updated_at = now()
          WHERE organization_id = $1 AND app_user_id = $2`,
        [organizationId, appUserId, verifiedAt],
      );
    },
    async recordLoginFailure(organizationId, appUserId, failedAttempts, lockedUntil, credentialVersion) {
      await pool.query(
        `UPDATE app_user_credentials
            SET failed_attempts = $3, locked_until = $4, updated_at = now()
          WHERE organization_id = $1 AND app_user_id = $2 AND credential_version = $5`,
        [organizationId, appUserId, failedAttempts, lockedUntil, credentialVersion],
      );
    },
    async recordLoginSuccess(organizationId, appUserId, credentialVersion) {
      await pool.query(
        `UPDATE app_user_credentials
            SET failed_attempts = 0, locked_until = NULL, updated_at = now()
          WHERE organization_id = $1 AND app_user_id = $2 AND credential_version = $3`,
        [organizationId, appUserId, credentialVersion],
      );
    },
    async updatePassword(organizationId, appUserId, passwordHash) {
      await pool.query(
        `UPDATE app_user_credentials SET password_hash = $3, updated_at = now()
          WHERE organization_id = $1 AND app_user_id = $2`,
        [organizationId, appUserId, passwordHash],
      );
    },

    async createRegistration(input: CreateAppUserRegistrationInput) {
      const { rows } = await pool.query<RegistrationRow>(
        `INSERT INTO app_user_registrations
           (organization_id, app_user_id, link_id, active, expires_at, created_by, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${REGISTRATION_COLUMNS}`,
        [
          input.organizationId,
          input.appUserId,
          input.linkId,
          input.active,
          input.expiresAt,
          input.createdBy,
          input.source,
        ],
      );
      return toRegistration(rows[0] as RegistrationRow);
    },
    async findRegistration(organizationId, linkId, appUserId) {
      const { rows } = await pool.query<RegistrationRow>(
        `SELECT ${REGISTRATION_COLUMNS} FROM app_user_registrations
          WHERE organization_id = $1 AND link_id = $2 AND app_user_id = $3`,
        [organizationId, linkId, appUserId],
      );
      return rows[0] ? toRegistration(rows[0]) : null;
    },
    async findRegistrationById(organizationId, registrationId) {
      const { rows } = await pool.query<RegistrationRow>(
        `SELECT ${REGISTRATION_COLUMNS} FROM app_user_registrations
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, registrationId],
      );
      return rows[0] ? toRegistration(rows[0]) : null;
    },
    async listRegistrations(organizationId, filter) {
      const conditions = ["organization_id = $1"];
      const values: unknown[] = [organizationId];
      if (filter?.linkId !== undefined && filter.linkId !== null) {
        values.push(filter.linkId);
        conditions.push(`link_id = $${values.length}`);
      }
      if (filter?.appUserId !== undefined && filter.appUserId !== null) {
        values.push(filter.appUserId);
        conditions.push(`app_user_id = $${values.length}`);
      }
      const { rows } = await pool.query<RegistrationRow>(
        `SELECT ${REGISTRATION_COLUMNS} FROM app_user_registrations
          WHERE ${conditions.join(" AND ")}
          ORDER BY registered_at DESC`,
        values,
      );
      return rows.map(toRegistration);
    },
    async updateRegistration(
      organizationId,
      registrationId,
      patch: UpdateAppUserRegistrationPatch,
    ) {
      const sets: string[] = [];
      const values: unknown[] = [organizationId, registrationId];
      if (patch.active !== undefined) {
        values.push(patch.active);
        sets.push(`active = $${values.length}`);
      }
      if (patch.expiresAt !== undefined) {
        values.push(patch.expiresAt);
        sets.push(`expires_at = $${values.length}`);
      }
      if (patch.activatedAt !== undefined) {
        values.push(patch.activatedAt);
        sets.push(`activated_at = $${values.length}`);
      }
      if (patch.deactivatedAt !== undefined) {
        values.push(patch.deactivatedAt);
        sets.push(`deactivated_at = $${values.length}`);
      }
      if (sets.length === 0) {
        const { rows } = await pool.query<RegistrationRow>(
          `SELECT ${REGISTRATION_COLUMNS} FROM app_user_registrations
            WHERE organization_id = $1 AND id = $2`,
          [organizationId, registrationId],
        );
        return rows[0] ? toRegistration(rows[0]) : null;
      }
      const { rows } = await pool.query<RegistrationRow>(
        `UPDATE app_user_registrations SET ${sets.join(", ")}
          WHERE organization_id = $1 AND id = $2 RETURNING ${REGISTRATION_COLUMNS}`,
        values,
      );
      return rows[0] ? toRegistration(rows[0]) : null;
    },

    async createSession(input: CreateAppUserSessionInput) {
      return withTenantTransaction(pool, input.organizationId, async (client) => {
        await lockCredentialVersion(client, input, true);
        const { rows } = await client.query<SessionRow>(
          `INSERT INTO app_user_sessions
            (organization_id, app_user_id, link_id, token_hash, expires_at, ip, user_agent, credential_version)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${SESSION_COLUMNS}`,
          [input.organizationId,input.appUserId,input.linkId,input.tokenHash,input.expiresAt,input.ip,
           input.userAgent,input.credentialVersion],
        );
        return toSession(rows[0] as SessionRow);
      });
    },
    async findSessionByTokenHash(tokenHash) {
      const { rows } = await pool.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM app_user_sessions WHERE token_hash = $1`,
        [tokenHash],
      );
      return rows[0] ? toSession(rows[0]) : null;
    },
    async touchSession(sessionId) {
      await pool.query(`UPDATE app_user_sessions SET last_seen_at = now() WHERE id = $1`, [
        sessionId,
      ]);
    },
    async revokeSession(sessionId, revokedAt) {
      await pool.query(
        `UPDATE app_user_sessions SET revoked_at = $2
          WHERE id = $1 AND revoked_at IS NULL`,
        [sessionId, revokedAt],
      );
    },
    async revokeSessionsForAppUser(organizationId, appUserId, linkId, revokedAt) {
      const result = await pool.query(
        `UPDATE app_user_sessions SET revoked_at = $4
          WHERE organization_id = $1 AND app_user_id = $2 AND link_id = $3 AND revoked_at IS NULL`,
        [organizationId, appUserId, linkId, revokedAt],
      );
      return result.rowCount ?? 0;
    },

    async createChallenge(input: CreateAppUserAuthChallengeInput) {
      return withTenantTransaction(pool, input.organizationId, async (client) => {
        if (input.appUserId === null)
          throw new ValidationError("Challenge de connexion invalide");
        await lockCredentialVersion(client, {...input,appUserId:input.appUserId}, input.purpose === "login_two_factor");
        const { rows } = await client.query<ChallengeRow>(
          `INSERT INTO app_user_auth_challenges
             (organization_id, app_user_id, link_id, purpose, email_normalized, code_hash, expires_at,
              max_attempts, ip, user_agent, credential_version)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${CHALLENGE_COLUMNS}`,
          [input.organizationId,input.appUserId,input.linkId,input.purpose,input.email,input.codeHash,
           input.expiresAt,input.maxAttempts,input.ip,input.userAgent,input.credentialVersion],
        );
        return toChallenge(rows[0] as ChallengeRow);
      });
    },
    async findChallengeById(organizationId, challengeId) {
      const { rows } = await pool.query<ChallengeRow>(
        `SELECT ${CHALLENGE_COLUMNS} FROM app_user_auth_challenges
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, challengeId],
      );
      return rows[0] ? toChallenge(rows[0]) : null;
    },
    async incrementChallengeAttempts(challengeId) {
      const { rows } = await pool.query<{ attempts: number }>(
        `UPDATE app_user_auth_challenges SET attempts = attempts + 1
          WHERE id = $1 RETURNING attempts`,
        [challengeId],
      );
      return rows[0]?.attempts ?? 0;
    },
    async consumeChallenge(challenge, codeHash) {
      return withTenantTransaction(pool, challenge.organizationId, async (client) => {
        if (challenge.appUserId === null || challenge.credentialVersion === null) return null;
        await lockCredentialVersion(client, {...challenge,appUserId:challenge.appUserId,credentialVersion:challenge.credentialVersion}, challenge.purpose === "login_two_factor");
        const { rows } = await client.query<ChallengeRow>(
          `UPDATE app_user_auth_challenges SET consumed_at=clock_timestamp()
            WHERE id=$1 AND code_hash=$2 AND organization_id=$3 AND link_id=$4
              AND app_user_id IS NOT DISTINCT FROM $5::uuid AND purpose=$6
              AND credential_version IS NOT DISTINCT FROM $7::integer
              AND consumed_at IS NULL AND expires_at>clock_timestamp() AND attempts<max_attempts
            RETURNING ${CHALLENGE_COLUMNS}`,
          [challenge.id,codeHash,challenge.organizationId,challenge.linkId,challenge.appUserId,
           challenge.purpose,challenge.credentialVersion],
        );
        return rows[0] ? toChallenge(rows[0]) : null;
      });
    },
    async countRecentChallenges(organizationId, linkId, email, since) {
      const { rows } = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM app_user_auth_challenges
          WHERE organization_id = $1 AND link_id = $2 AND email_normalized = $3 AND created_at >= $4`,
        [organizationId, linkId, email, since],
      );
      return Number(rows[0]?.count ?? 0);
    },
  };
}
