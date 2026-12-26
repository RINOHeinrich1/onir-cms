import type { Pool } from "pg";
import { UnauthorizedError, ValidationError } from "@/application/errors";
import { type AccountPasswordChange, parseAccountPasswordChange } from "@/domain/account-password";
import {
  hashAppUserPassword,
  verifyAppUserPassword,
} from "@/infrastructure/auth/app-user-password";
import { withTenantTransaction } from "./tenant-transaction";

export type AccountPasswordScope = {
  organizationId: string;
  linkId: string;
  linkHash: string;
  sessionHash: string;
};
export type PasswordChangeOutcome =
  | { status: "changed" }
  | { status: "incorrect" }
  | { status: "limited" };

/** Validation, compteur durable et rotation dans une unique transaction.
 * Ordre des verrous : lien/org/canal, credential, session/inscription.
 * Le trigger 0177 invalide toutes les sessions et challenges de CE compte.
 */
export async function changeAccountPassword(
  pool: Pool,
  scope: AccountPasswordScope,
  input: AccountPasswordChange,
): Promise<PasswordChangeOutcome> {
  const change = parseAccountPasswordChange(input);
  if (!change) throw new ValidationError("Mot de passe invalide ou identique");
  return withTenantTransaction<PasswordChangeOutcome>(
    pool,
    scope.organizationId,
    async (client) => {
      const { organizationId, linkId, linkHash, sessionHash } = scope;
      const link = await client.query(
        `SELECT 1 FROM chat_links l JOIN organizations o ON o.id=l.organization_id
       JOIN chat_link_channels ch ON ch.link_id=l.id AND ch.channel='page'
       WHERE l.id=$1 AND l.organization_id=$2 AND l.token_hash=$3 AND l.type='standard'
       AND l.actif AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp())
       AND o.suspended_at IS NULL AND ch.enabled AND ch.identification_mode='registered'
       FOR SHARE OF l,o,ch`,
        [linkId, organizationId, linkHash],
      );
      if (link.rowCount !== 1) throw new UnauthorizedError();

      // Do not lock the session before the credential: the rotation trigger
      // writes all sessions. The second SELECT revalidates the session under lock.
      const result = await client.query<{
        app_user_id: string;
        password_hash: string;
        credential_version: number;
        password_change_failures: number;
        locked: boolean;
        reset_counter: boolean;
      }>(
        `SELECT c.app_user_id,c.password_hash,c.credential_version,c.password_change_failures,
        COALESCE(c.password_change_locked_until>clock_timestamp(),false) AS locked,
        COALESCE(c.password_change_locked_until<=clock_timestamp(),false) AS reset_counter
       FROM app_user_credentials c JOIN app_user_sessions s
         ON s.organization_id=c.organization_id AND s.link_id=c.link_id AND s.app_user_id=c.app_user_id
       WHERE c.organization_id=$1 AND c.link_id=$2 AND s.token_hash=$3
        AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
        AND s.credential_version=c.credential_version AND c.email_verified_at IS NOT NULL
       FOR UPDATE OF c`,
        [organizationId, linkId, sessionHash],
      );
      const credential = result.rows[0];
      if (!credential) throw new UnauthorizedError();
      const scopeValues = [
        organizationId,
        linkId,
        credential.app_user_id,
        sessionHash,
        credential.credential_version,
      ];
      const current = await client.query(
        `SELECT 1 FROM app_user_sessions s
       JOIN app_user_registrations r ON r.organization_id=s.organization_id AND r.link_id=s.link_id AND r.app_user_id=s.app_user_id
       WHERE s.organization_id=$1 AND s.link_id=$2 AND s.app_user_id=$3 AND s.token_hash=$4
        AND s.credential_version=$5 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
        AND r.active AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp())
       FOR UPDATE OF s FOR SHARE OF r`,
        scopeValues,
      );
      if (current.rowCount !== 1) throw new UnauthorizedError();
      if (credential.locked) return { status: "limited" };
      if (!verifyAppUserPassword(change.currentPassword, credential.password_hash)) {
        const failures = (credential.reset_counter ? 0 : credential.password_change_failures) + 1;
        await client.query(
          `UPDATE app_user_credentials SET password_change_failures=LEAST($4,5),
         password_change_locked_until=CASE WHEN $4>=5 THEN clock_timestamp()+interval '15 minutes' ELSE NULL END
         WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3`,
          [organizationId, linkId, credential.app_user_id, failures],
        );
        // Return rather than throw, so that failed attempts commit on both nodes.
        return { status: failures >= 5 ? "limited" : "incorrect" };
      }
      const passwordHash = hashAppUserPassword(change.newPassword);
      const updated = await client.query(
        `UPDATE app_user_credentials SET password_hash=$6,failed_attempts=0,locked_until=NULL,
       password_change_failures=0,password_change_locked_until=NULL,updated_at=clock_timestamp()
       WHERE organization_id=$1 AND link_id=$2 AND app_user_id=$3 AND credential_version=$5
         AND EXISTS (SELECT 1 FROM app_user_sessions s
           JOIN app_user_registrations r ON r.organization_id=s.organization_id AND r.link_id=s.link_id AND r.app_user_id=s.app_user_id
           WHERE s.organization_id=$1 AND s.link_id=$2 AND s.app_user_id=$3 AND s.token_hash=$4
             AND s.credential_version=$5 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
             AND r.active AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp()))
         AND EXISTS (SELECT 1 FROM chat_links l WHERE l.id=$2 AND l.organization_id=$1
            AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()))`,
        [...scopeValues, passwordHash],
      );
      if (updated.rowCount !== 1) throw new UnauthorizedError();
      return { status: "changed" };
    },
  );
}
