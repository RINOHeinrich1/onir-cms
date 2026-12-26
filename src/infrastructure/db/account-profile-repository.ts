import type { Pool } from "pg";
import { ConflictError, UnauthorizedError } from "@/application/errors";
import {
  type AccountProfileModel,
  type AccountProfileSnapshot,
  accountProfileDto,
  prepareAccountProfileUpdate,
} from "@/application/use-cases/app-users/account-profile";
import type { AccountProfilePatch } from "@/domain/account-profile";
import { profileRecord } from "@/domain/account-profile";
import type { TemplateField } from "@/domain/entities/chat-template";
import { withTenantTransaction } from "./tenant-transaction";

type ProfileRow = {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  profile_model_id: string | null;
  profile_model_version: number | null;
  profile_data: unknown;
  row_version: string;
};

/** Une opération, une transaction tenant. Le principal est choisi par la session,
 * pas par le corps HTTP. Toutes les lectures sensibles sont refaites sous verrou. */
export async function accessAccountProfile(
  pool: Pool,
  scope: { organizationId: string; linkId: string; linkHash: string; sessionHash: string },
  patch?: AccountProfilePatch,
) {
  return withTenantTransaction(pool, scope.organizationId, async (client) => {
    const { organizationId, linkId, linkHash, sessionHash } = scope;
    // Lock configuration and org first; no stale runtime cache determines the model.
    const link = (
      await client.query<{ profile_model_id: string | null }>(
        `SELECT l.profile_model_id FROM chat_links l
       JOIN organizations o ON o.id=l.organization_id
       JOIN chat_link_channels ch ON ch.link_id=l.id AND ch.channel='page'
       WHERE l.id=$1 AND l.organization_id=$2 AND l.token_hash=$3 AND l.type='standard'
        AND l.actif AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp())
        AND o.suspended_at IS NULL AND ch.enabled AND ch.identification_mode='registered'
       FOR SHARE OF l,o,ch`,
        [linkId, organizationId, linkHash],
      )
    ).rows[0];
    if (!link) throw new UnauthorizedError();
    // Credential before session locks, same order as password rotation (M03).
    const credential = await client.query(
      `SELECT 1 FROM app_user_credentials c JOIN app_user_sessions s
        ON s.organization_id=c.organization_id AND s.link_id=c.link_id AND s.app_user_id=c.app_user_id
        WHERE c.organization_id=$1 AND c.link_id=$2 AND s.token_hash=$3
          AND s.credential_version=c.credential_version AND s.revoked_at IS NULL
          AND s.expires_at>clock_timestamp() AND c.email_verified_at IS NOT NULL
        FOR SHARE OF c`,
      [organizationId, linkId, sessionHash],
    );
    if (credential.rowCount !== 1) throw new UnauthorizedError();
    // Same transaction: current session, registration and credentials are locked
    // against revocation/disable, and profile row against concurrent account edits.
    const row = (
      await client.query<ProfileRow>(
        `SELECT p.id,p.nom,p.prenom,c.email_normalized AS email,p.profile_model_id,
        p.profile_model_version,p.profile_data,
        p.xmin::text || ':' || p.updated_at::text AS row_version
       FROM app_user_sessions s
       JOIN app_users p ON p.id=s.app_user_id AND p.organization_id=s.organization_id AND p.link_id=s.link_id
       JOIN app_user_credentials c ON c.app_user_id=p.id AND c.organization_id=p.organization_id AND c.link_id=p.link_id
       JOIN app_user_registrations r ON r.app_user_id=p.id AND r.organization_id=p.organization_id AND r.link_id=p.link_id
       WHERE s.organization_id=$1 AND s.link_id=$2 AND s.token_hash=$3
        AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
        AND r.active AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp())
        AND c.email_verified_at IS NOT NULL AND s.credential_version=c.credential_version
       FOR SHARE OF s,r ${patch === undefined ? "FOR SHARE OF p" : "FOR UPDATE OF p"}`,
        [organizationId, linkId, sessionHash],
      )
    ).rows[0];
    if (!row) throw new UnauthorizedError();
    let model: AccountProfileModel | null = null;
    if (link.profile_model_id !== null) {
      const candidate = (
        await client.query<{
          id: string;
          version: number;
          fields: unknown;
          ownership_policy: string;
        }>(
          `SELECT id,version,fields,ownership_policy FROM fiche_collectes
         WHERE organization_id=$1 AND id=$2 FOR SHARE`,
          [organizationId, link.profile_model_id],
        )
      ).rows[0];
      if (!candidate || !Array.isArray(candidate.fields) || candidate.ownership_policy === "owner")
        throw new ConflictError("Modèle de profil indisponible");
      model = {
        id: candidate.id,
        version: candidate.version,
        fields: candidate.fields as TemplateField[],
      };
    }
    if (!profileRecord(row.profile_data)) throw new ConflictError("Profil incompatible");
    const snapshot: AccountProfileSnapshot = {
      userId: row.id,
      linkId,
      nom: row.nom,
      prenom: row.prenom,
      email: row.email,
      storedModelId: row.profile_model_id,
      storedVersion: row.profile_model_version,
      data: row.profile_data,
      rowVersion: row.row_version,
      model,
    };
    if (patch === undefined) return accountProfileDto(snapshot);
    const next = prepareAccountProfileUpdate(snapshot, patch);
    const result = await client.query<{ row_version: string }>(
      `UPDATE app_users SET nom=$4, prenom=$5, profile_data=$6::jsonb,
        profile_model_id=$7, profile_model_version=$8, updated_at=clock_timestamp()
       WHERE organization_id=$1 AND link_id=$2 AND id=$3
        AND EXISTS (SELECT 1 FROM chat_links l WHERE l.id=$2 AND l.organization_id=$1
          AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp()))
        AND EXISTS (SELECT 1 FROM app_user_sessions s
          JOIN app_user_registrations r ON r.organization_id=s.organization_id AND r.link_id=s.link_id AND r.app_user_id=s.app_user_id
          WHERE s.organization_id=$1 AND s.link_id=$2 AND s.app_user_id=$3 AND s.token_hash=$9
           AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
           AND r.active AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp()))
       RETURNING xmin::text || ':' || updated_at::text AS row_version`,
      [
        organizationId,
        linkId,
        row.id,
        next.nom,
        next.prenom,
        JSON.stringify(next.data),
        next.modelId,
        next.modelVersion,
        sessionHash,
      ],
    );
    const saved = result.rows[0];
    if (!saved) throw new UnauthorizedError();
    return accountProfileDto({
      ...snapshot,
      nom: next.nom,
      prenom: next.prenom,
      data: next.data,
      storedModelId: next.modelId,
      storedVersion: next.modelVersion,
      rowVersion: saved.row_version,
    });
  });
}
