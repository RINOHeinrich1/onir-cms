import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { type Actor, actorCan } from "@/application/actor";
import { ConflictError, ForbiddenError } from "@/application/errors";
import type { Session } from "@/application/ports/session-repository";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";

export type BundleTransactionIsolation = "REPEATABLE READ" | "SERIALIZABLE READ WRITE";
export type BundleOrganizationLock = "SHARE" | "UPDATE";

export type BundleTransactionOptions = Readonly<{
  isolation: BundleTransactionIsolation;
  organizationLock: BundleOrganizationLock;
}>;

/** Shared native import/provisioning transaction boundary. Locks the tenant
 * row before session/user/membership locks; RLS context is transaction-local. */
export async function openBundleTransaction(
  client: PoolClient,
  organizationId: string,
  options: BundleTransactionOptions,
): Promise<void> {
  await client.query(`BEGIN ISOLATION LEVEL ${options.isolation}`);
  await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
  await client.query("SET LOCAL statement_timeout = '20s'");
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
  const locked = await client.query(
    `SELECT id, suspended_at FROM organizations WHERE id = $1 FOR ${options.organizationLock}`,
    [organizationId],
  );
  if (locked.rowCount !== 1 || locked.rows[0]?.suspended_at !== null)
    throw new ConflictError("Organisation indisponible");
}

/** Shared reauthorization of an active session/actor/role/membership inside
 * the transaction. The native function locks session/user rows; membership is
 * locked FOR SHARE. Returned actor is the fresh server authority. */
export async function revalidateBundleCommitActor(
  client: PoolClient,
  actor: Actor,
  session: Session,
): Promise<Actor> {
  const { rows } = await client.query<{
    session_id: string;
    user_id: string;
    active_organization_id: string | null;
    expires_at: Date;
    is_super_admin: boolean;
    actif: boolean;
    org_suspended_at: Date | null;
  }>(
    `SELECT session_id, user_id, active_organization_id, expires_at,
            is_super_admin, actif, org_suspended_at
       FROM auth_lock_bundle_import_session($1,$2,$3,$4)`,
    [session.tokenHash, session.id, actor.id, actor.organizationId],
  );
  const row = rows[0];
  if (
    !row ||
    row.session_id !== session.id ||
    row.user_id !== actor.id ||
    row.active_organization_id !== actor.organizationId ||
    new Date(row.expires_at).getTime() <= Date.now() ||
    !row.actif ||
    row.org_suspended_at !== null
  )
    throw new ForbiddenError("Contexte d'importation révoqué");
  if (row.is_super_admin !== actor.isSuperAdmin) throw new ForbiddenError("Rôle modifié");
  const membership = await client.query<{ role: string }>(
    "SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2 FOR SHARE",
    [actor.organizationId, actor.id],
  );
  const memberRole = membership.rows[0]?.role ?? null;
  if (memberRole !== null) {
    if (membership.rowCount !== 1) throw new ForbiddenError("Membership révoquée");
    if (memberRole !== actor.role && !actor.isSuperAdmin) throw new ForbiddenError("Rôle modifié");
  } else if (!actor.isSuperAdmin) {
    throw new ForbiddenError("Membership absente");
  }
  return {
    id: actor.id,
    organizationId: row.active_organization_id,
    role: (memberRole as Actor["role"]) ?? (actor.isSuperAdmin ? "admin" : null),
    isSuperAdmin: row.is_super_admin,
    organizationSuspended: false,
  };
}

export function assertBundleCommitActions(
  actor: Actor,
  actions: readonly string[],
  message = "Droits insuffisants",
): void {
  for (const action of actions) {
    if (!actorCan(actor, action as never)) throw new ForbiddenError(message);
  }
}

/** Preserves the historical V1 MAC byte-for-byte when called with its parts.
 * Project requests use a distinct domain and include their session context. */
export function bundleRequestMacFromParts(secret: string, parts: readonly unknown[]): string {
  if (!secret) throw new Error("Import MAC key unavailable");
  return createHmac("sha256", secret).update(canonicalBundleJson(parts)).digest("hex");
}

export function sameBundleRequestMac(a: string, b: string): boolean {
  return (
    /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  );
}
