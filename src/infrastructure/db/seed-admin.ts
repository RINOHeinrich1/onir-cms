/**
 * Seed du compte administrateur par défaut (A016, US-AUTH-001, ADR-0025 §8).
 * Le mot de passe est HASHÉ (scrypt) — jamais stocké en clair — et la rotation
 * est forcée (`must_change_password = true`) à la première connexion.
 * Le compte est super-admin et reçoit une membership `admin` sur `Onirtech`
 * ainsi que sur son organisation personnelle provisionnée.
 *
 * CLI : `npm run db:seed` (via `seed-admin.cli.ts`).
 */

import { defaultOrganizationName } from "@/domain/entities/organization";
import { normalizeEmail } from "@/domain/entities/user";
import { hashPassword } from "@/domain/password";
import { defaultAdmin } from "@/lib/env";
import { getMigrationPool } from "./pool";

export type SeedAdminResult = {
  created: boolean;
  email: string;
};

export async function seedAdmin(): Promise<SeedAdminResult> {
  const { email, password } = defaultAdmin();
  const normalized = normalizeEmail(email);
  const client = await getMigrationPool().connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
      normalized,
    ]);
    if (existing.rows[0] !== undefined) {
      await client.query("COMMIT");
      return { created: false, email: normalized };
    }
    await client.query(
      "INSERT INTO organizations (name, created_by) VALUES ('Onirtech', NULL) ON CONFLICT DO NOTHING",
    );
    const legacyRows = await client.query<{ id: string }>(
      "SELECT id FROM organizations WHERE lower(name) = lower('Onirtech')",
    );
    const legacy = legacyRows.rows[0];
    if (legacy === undefined) throw new Error("Organisation legacy introuvable");
    const userRows = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, role, must_change_password, actif, is_super_admin)
       VALUES ($1, $2, 'admin', true, true, true) RETURNING id`,
      [normalized, hashPassword(password)],
    );
    const user = userRows.rows[0];
    if (user === undefined) throw new Error("Création super-admin échouée");
    await client.query(
      "INSERT INTO organization_members (organization_id, user_id, role, created_by) VALUES ($1, $2, 'admin', $3) ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now()",
      [legacy.id, user.id, user.id],
    );
    const personalName = defaultOrganizationName(normalized);
    await client.query(
      "INSERT INTO organizations (name, created_by) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [personalName, user.id],
    );
    const personalRows = await client.query<{ id: string }>(
      "SELECT id FROM organizations WHERE lower(name) = lower($1)",
      [personalName],
    );
    const personal = personalRows.rows[0];
    if (personal === undefined) throw new Error("Organisation personnelle introuvable");
    await client.query(
      "INSERT INTO organization_members (organization_id, user_id, role, created_by) VALUES ($1, $2, 'admin', $3) ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now()",
      [personal.id, user.id, user.id],
    );
    await client.query(
      "UPDATE users SET last_active_organization_id = $1, updated_at = now() WHERE id = $2",
      [legacy.id, user.id],
    );
    await client.query("COMMIT");
    return { created: true, email: normalized };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
