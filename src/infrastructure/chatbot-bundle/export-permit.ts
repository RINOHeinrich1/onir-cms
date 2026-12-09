import type { Pool } from "pg";
import { AppError } from "@/application/errors";

// Distinct namespaces for the two-key PostgreSQL advisory locks. One per
// organization and two simultaneous exports across all app instances.
const ORG_NAMESPACE = 175021;
const GLOBAL_NAMESPACE = 175022;
const SLOTS = 2;
let active = 0;

function busy(): AppError {
  return new AppError("Capacité d'export temporairement saturée", 503, "bundle_export_busy");
}

/** Session locks stay held across both snapshots, reauthorization and audit.
 * The dedicated connection is destroyed on all paths (including errors),
 * preventing a pooled session from retaining a lock. Never release early
 * while asynchronous work is still running. */
export async function withBundleExportPermit<T>(
  pool: Pick<Pool, "connect">,
  org: string,
  run: (assertHeld: () => void) => Promise<T>,
): Promise<T> {
  if (active >= SLOTS) throw busy();
  active++;
  try {
    const client = await pool.connect();
    let lost = false;
    const onError = () => {
      lost = true;
    };
    client.on("error", onError);
    function assertHeld(): void {
      if (lost) throw busy();
    }
    try {
      await client.query("SET statement_timeout = '5s'");
      const tenant = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1::integer, hashtext($2)) AS locked",
        [ORG_NAMESPACE, org],
      );
      if (tenant.rows[0]?.locked !== true) throw busy();
      let acquired = false;
      for (let slot = 0; slot < SLOTS; slot++) {
        const result = await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock($1::integer, $2::integer) AS locked",
          [GLOBAL_NAMESPACE, slot],
        );
        if (result.rows[0]?.locked === true) {
          acquired = true;
          break;
        }
      }
      if (!acquired) throw busy();
      assertHeld();
      const result = await run(assertHeld);
      // A network failure is also detectable if no error event has fired yet.
      await client.query("SELECT 1");
      assertHeld();
      return result;
    } finally {
      // Explicit unlock for prompt reuse across instances. Destruction remains
      // the fail-safe even if the unlock cannot be confirmed.
      try {
        if (!lost) await client.query("SELECT pg_advisory_unlock_all()");
      } catch {
        // The connection is destroyed below; never return it to the pool.
      } finally {
        client.removeListener("error", onError);
        client.release(true);
      }
    }
  } finally {
    active--;
  }
}
