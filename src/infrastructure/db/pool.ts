import { Pool } from "pg";
import { databaseUrl, migrationDatabaseUrl } from "@/lib/env";

let pool: Pool | undefined;

/** Pool PostgreSQL singleton (A013) — accès unique et réutilisé dans le process. */
export function getPool(): Pool {
  if (pool === undefined) {
    pool = new Pool({
      connectionString: databaseUrl(),
      max: 10,
    });
  }
  return pool;
}

/** Pool owner dédié aux migrations et scripts d'administration. */
export function getMigrationPool(): Pool {
  return new Pool({
    connectionString: migrationDatabaseUrl(),
    max: 2,
  });
}
