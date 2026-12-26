import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import type { Role } from "@/domain/entities/user";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../src/infrastructure/db/migrations",
);

/**
 * Base de test obligatoire : refuse une URL qui ne désigne pas explicitement une
 * base jetable. Aucune exécution ne doit pouvoir toucher la production.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (url === undefined || url.trim() === "") {
    throw new Error("TEST_DATABASE_URL est requis pour les tests d'intégration");
  }
  const database = new URL(url).pathname.replace(/^\//, "");
  if (database === "onir_cms" || !/test|_mt_/i.test(database)) {
    throw new Error(
      `Base de test refusée : « ${database} ». Le nom doit contenir « test » (base jetable).`,
    );
  }
  return url;
}

/** Recrée le schéma public puis applique toutes les migrations dans l'ordre. */
export async function setupDb(through?: string): Promise<Pool> {
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 5 });
  await pool.query("DROP SCHEMA IF EXISTS public CASCADE");
  await pool.query("CREATE SCHEMA public");
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );

  const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql")).sort();
  if (through !== undefined && !files.includes(through))
    throw new Error("Migration de test inconnue");
  for (const name of files) {
    if (through !== undefined && name > through) break;
    const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
    await pool.query(sql);
    await pool.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
  }
  return pool;
}

export async function makeOrganization(pool: Pool, name: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO organizations (name) VALUES ($1) RETURNING id",
    [name],
  );
  const row = rows[0];
  if (!row) throw new Error("Échec de création de l'organisation de test");
  return row.id;
}

export async function makeUser(
  pool: Pool,
  email: string,
  options: { superAdmin?: boolean; role?: Role } = {},
): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, role, is_super_admin)
       VALUES ($1, 'test-hash', $2, $3) RETURNING id`,
      [email, options.role ?? "admin", options.superAdmin ?? false],
    );
    const row = rows[0];
    if (!row) throw new Error("Échec de création de l'utilisateur de test");
    const org = await client.query<{ id: string }>(
      "INSERT INTO organizations (name, created_by) VALUES ($1, $2) RETURNING id",
      [`Org personnelle ${email}`, row.id],
    );
    const organizationId = org.rows[0]?.id;
    if (!organizationId) throw new Error("Échec de création de l'organisation de test");
    await client.query(
      `INSERT INTO organization_members (organization_id, user_id, role, created_by)
       VALUES ($1, $2, 'admin', $2)`,
      [organizationId, row.id],
    );
    await client.query("UPDATE users SET last_active_organization_id = $1 WHERE id = $2", [
      organizationId,
      row.id,
    ]);
    await client.query("COMMIT");
    return row.id;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function addMembership(
  pool: Pool,
  organizationId: string,
  userId: string,
  role: Role = "admin",
): Promise<void> {
  await pool.query(
    `INSERT INTO organization_members (organization_id, user_id, role, created_by)
     VALUES ($1, $2, $3, $2)
     ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [organizationId, userId, role],
  );
}
