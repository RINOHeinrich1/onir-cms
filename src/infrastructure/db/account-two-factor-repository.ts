import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AppError, ForbiddenError, UnauthorizedError, ValidationError } from "@/application/errors";
import type { AccountTwoFactorCommand } from "@/domain/account-two-factor";
import { verifyAppUserPassword } from "@/infrastructure/auth/app-user-password";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import type { AccountPasswordScope } from "./account-password-repository";
import { withTenantTransaction } from "./tenant-transaction";

type Purpose = "account_two_factor_enable" | "account_two_factor_disable";
type Credential = {
  app_user_id: string;
  password_hash: string;
  credential_version: number;
  email_normalized: string;
  personal_two_factor: boolean;
  password_change_failures: number;
  locked: boolean;
  reset_counter: boolean;
};
type Account = {
  credential: Credential;
  mandatory: boolean;
  sessionId: string;
  values: [string, string, string, number, string];
};
type Challenge = {
  id: string;
  purpose: Purpose;
  code_hash: string;
  delivery_confirmed: boolean;
  attempts: number;
  max_attempts: number;
};
type Issued = {
  status: "issued";
  challengeId: string;
  expiresAt: string;
  purpose: Purpose;
  email: string;
  code: string;
};
export type AccountTwoFactorOutcome =
  | Issued
  | { status: "changed" | "incorrect" | "limited" | "invalid" };

function hashCode(code: string): string {
  // A code of the same digits for login or email verification cannot be reused.
  return createHmac("sha256", sessionSecret())
    .update("account-two-factor:" + code)
    .digest("hex");
}
function newCode(previous?: string): string {
  let code: string;
  do {
    code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  } while (hashCode(code) === previous);
  return code;
}

/** One lock order throughout M03/M04: link/org/channel, credential, session/registration,
 * then challenges. The second session read prevents using a just-revoked session. */
async function lockAccount(client: PoolClient, scope: AccountPasswordScope): Promise<Account> {
  const { organizationId, linkId, linkHash, sessionHash } = scope;
  const link = await client.query<{ registration_two_factor_required: boolean }>(
    `SELECT l.registration_two_factor_required FROM chat_links l JOIN organizations o ON o.id=l.organization_id
      JOIN chat_link_channels ch ON ch.link_id=l.id AND ch.channel='page'
      WHERE l.id=$1 AND l.organization_id=$2 AND l.token_hash=$3 AND l.type='standard'
      AND l.actif AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()) AND o.suspended_at IS NULL
      AND ch.enabled AND ch.identification_mode='registered' FOR SHARE OF l,o,ch`,
    [linkId, organizationId, linkHash],
  );
  if (link.rowCount !== 1) throw new UnauthorizedError();
  const result = await client.query<Credential>(
    `SELECT c.app_user_id,c.password_hash,c.credential_version,c.email_normalized,c.personal_two_factor,c.password_change_failures,
       COALESCE(c.password_change_locked_until>clock_timestamp(),false) AS locked,
       COALESCE(c.password_change_locked_until<=clock_timestamp(),false) AS reset_counter
      FROM app_user_credentials c JOIN app_user_sessions s
       ON s.organization_id=c.organization_id AND s.link_id=c.link_id AND s.app_user_id=c.app_user_id
      WHERE c.organization_id=$1 AND c.link_id=$2 AND s.token_hash=$3
       AND c.email_verified_at IS NOT NULL AND s.credential_version=c.credential_version
       AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      FOR UPDATE OF c`,
    [organizationId, linkId, sessionHash],
  );
  const credential = result.rows[0];
  if (!credential) throw new UnauthorizedError();
  const values: [string, string, string, number, string] = [
    organizationId,
    linkId,
    credential.app_user_id,
    credential.credential_version,
    sessionHash,
  ];
  const current = await client.query<{ id: string }>(
    `SELECT s.id FROM app_user_sessions s JOIN app_user_registrations r
       ON r.organization_id=s.organization_id AND r.link_id=s.link_id AND r.app_user_id=s.app_user_id
      WHERE s.organization_id=$1 AND s.link_id=$2 AND s.app_user_id=$3 AND s.credential_version=$4
       AND s.token_hash=$5 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
       AND r.active AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp())
      FOR UPDATE OF s FOR SHARE OF r`,
    values,
  );
  if (!current.rows[0]) throw new UnauthorizedError();
  return {
    credential,
    mandatory: link.rows[0]!.registration_two_factor_required,
    sessionId: current.rows[0].id,
    values,
  };
}

export async function readAccountTwoFactor(pool: Pool, scope: AccountPasswordScope) {
  return withTenantTransaction(pool, scope.organizationId, async (client) => {
    const a = await lockAccount(client, scope);
    return {
      personal: a.credential.personal_two_factor,
      mandatory: a.mandatory,
      effective: a.mandatory || a.credential.personal_two_factor,
    };
  });
}
function assertChange(a: Account, enable: boolean) {
  if (a.mandatory)
    throw new ForbiddenError("Double authentification imposée par cette application");
  if (a.credential.personal_two_factor === enable)
    throw new ValidationError("Préférence déjà appliquée");
}
async function loadChallenge(client: PoolClient, a: Account, id: string): Promise<Challenge> {
  const row = await client.query<Challenge>(
    `SELECT id,purpose,code_hash,delivery_confirmed,attempts,max_attempts
       FROM app_user_auth_challenges WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3
        AND credential_version=$4 AND account_session_id=$5 AND id=$6
        AND purpose IN ('account_two_factor_enable','account_two_factor_disable')
        AND email_normalized=$7 AND consumed_at IS NULL AND expires_at>clock_timestamp()
        AND attempts<max_attempts FOR UPDATE`,
    [...a.values.slice(0, 4), a.sessionId, id, a.credential.email_normalized],
  );
  if (!row.rows[0] || !row.rows[0].delivery_confirmed)
    throw new ValidationError("Code invalide ou expiré");
  return row.rows[0];
}

async function issue(
  client: PoolClient,
  a: Account,
  purpose: Purpose,
  previous?: Challenge,
): Promise<Issued> {
  const res = await client.query<{ count: number; too_soon: boolean }>(
    `SELECT count(*)::int AS count,COALESCE(bool_or(created_at>clock_timestamp()-interval '30 seconds'),false) AS too_soon
     FROM app_user_auth_challenges WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3
       AND purpose IN ('account_two_factor_enable','account_two_factor_disable')
       AND created_at>clock_timestamp()-interval '15 minutes'`,
    a.values.slice(0, 3),
  );
  if (res.rows[0]!.count >= 5 || res.rows[0]!.too_soon)
    throw new AppError("Trop de demandes de code. Réessayez plus tard.", 429);
  // A new operation or resend invalidates both prior security purposes for this account.
  await client.query(
    `UPDATE app_user_auth_challenges SET consumed_at=clock_timestamp()
    WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3 AND consumed_at IS NULL
      AND purpose IN ('account_two_factor_enable','account_two_factor_disable')`,
    a.values.slice(0, 3),
  );
  const code = newCode(previous?.code_hash);
  const created = await client.query<{ id: string; expires_at: Date }>(
    `INSERT INTO app_user_auth_challenges
       (organization_id,link_id,app_user_id,credential_version,account_session_id,purpose,
        email_normalized,code_hash,expires_at,max_attempts,delivery_confirmed)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+interval '10 minutes',5,false)
     RETURNING id,expires_at`,
    [...a.values.slice(0, 4), a.sessionId, purpose, a.credential.email_normalized, hashCode(code)],
  );
  const row = created.rows[0]!;
  return {
    status: "issued",
    challengeId: row.id,
    expiresAt: row.expires_at.toISOString(),
    purpose,
    email: a.credential.email_normalized,
    code,
  };
}

export async function changeAccountTwoFactor(
  pool: Pool,
  scope: AccountPasswordScope,
  input: AccountTwoFactorCommand,
): Promise<AccountTwoFactorOutcome> {
  return withTenantTransaction<AccountTwoFactorOutcome>(
    pool,
    scope.organizationId,
    async (client) => {
      const a = await lockAccount(client, scope);
      if (input.action === "start") {
        assertChange(a, input.enable);
        if (a.credential.locked) return { status: "limited" };
        if (!verifyAppUserPassword(input.currentPassword, a.credential.password_hash)) {
          const failures =
            (a.credential.reset_counter ? 0 : a.credential.password_change_failures) + 1;
          await client.query(
            `UPDATE app_user_credentials SET password_change_failures=LEAST($4,5),
          password_change_locked_until=CASE WHEN $4>=5 THEN clock_timestamp()+interval '15 minutes' ELSE NULL END
          WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3`,
            [...a.values.slice(0, 3), failures],
          );
          // A refusal is committed so the M03 counter is also effective here.
          return { status: failures >= 5 ? "limited" : "incorrect" };
        }
        await client.query(
          `UPDATE app_user_credentials SET password_change_failures=0,password_change_locked_until=NULL
        WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3`,
          a.values.slice(0, 3),
        );
        return issue(
          client,
          a,
          input.enable ? "account_two_factor_enable" : "account_two_factor_disable",
        );
      }
      const challenge = await loadChallenge(client, a, input.challengeId);
      const enable = challenge.purpose === "account_two_factor_enable";
      assertChange(a, enable); // Mandatory at confirmation/resend, not merely when issued.
      if (input.action === "resend") return issue(client, a, challenge.purpose, challenge);
      const expected = Buffer.from(challenge.code_hash, "hex");
      const actual = Buffer.from(hashCode(input.code), "hex");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await client.query(
          `UPDATE app_user_auth_challenges SET attempts=attempts+1 WHERE id=$1
        AND consumed_at IS NULL AND attempts<max_attempts`,
          [challenge.id],
        );
        return { status: "invalid" };
      }
      // Consume and apply in one transaction. 0177 revokes all old sessions/challenges
      // and its version lock forbids delayed login proofs.
      const consumed = await client.query(
        `UPDATE app_user_auth_challenges SET consumed_at=clock_timestamp()
      WHERE id=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp() AND attempts<max_attempts
      AND delivery_confirmed`,
        [challenge.id],
      );
      if (consumed.rowCount !== 1) return { status: "invalid" };
      const changed = await client.query(
        `UPDATE app_user_credentials SET personal_two_factor=$5,updated_at=clock_timestamp()
      WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3 AND credential_version=$4
      AND EXISTS(SELECT 1 FROM app_user_sessions s JOIN app_user_registrations r
          ON r.organization_id=s.organization_id AND r.link_id=s.link_id AND r.app_user_id=s.app_user_id
        WHERE s.id=$6 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
          AND r.active AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp()))
      AND EXISTS(SELECT 1 FROM chat_links l WHERE l.id=$2 AND l.organization_id=$1
        AND NOT l.registration_two_factor_required AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()))`,
        [...a.values.slice(0, 4), enable, a.sessionId],
      );
      if (changed.rowCount !== 1) throw new UnauthorizedError();
      return { status: "changed" };
    },
  );
}

/** Only after SMTP acknowledged send. An undelivered/superseded code is unusable.
 * Never keep a database transaction open across SMTP I/O. */
export async function confirmAccountTwoFactorDelivery(
  pool: Pool,
  scope: AccountPasswordScope,
  id: string,
): Promise<void> {
  await withTenantTransaction(pool, scope.organizationId, async (client) => {
    const a = await lockAccount(client, scope);
    if (a.mandatory)
      throw new ForbiddenError("Double authentification imposée par cette application");
    const updated = await client.query(
      `UPDATE app_user_auth_challenges SET delivery_confirmed=true
      WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3 AND credential_version=$4
      AND account_session_id=$5 AND id=$6 AND purpose IN ('account_two_factor_enable','account_two_factor_disable')
      AND consumed_at IS NULL AND expires_at>clock_timestamp() AND NOT delivery_confirmed`,
      [...a.values.slice(0, 4), a.sessionId, id],
    );
    if (updated.rowCount !== 1) throw new ValidationError("Demande de code devenue obsolète");
  });
}
