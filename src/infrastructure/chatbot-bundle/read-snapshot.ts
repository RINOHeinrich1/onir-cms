import type { Pool } from "pg";

/** The query-only capability is tied to this transaction. Repositories with
 * write methods cannot obtain another connection through it. */
export async function withBundleReadSnapshot<T>(
  pool: Pick<Pool, "connect">,
  org: string,
  read: (db: Pick<Pool, "query" | "connect">) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let transaction = false;
  let discard = false;
  // A checked-out connection may fail while awaiting object storage, when no
  // query promise is active (e.g. idle transaction timeout). Observe errors.
  const onConnectionError = () => {
    discard = true;
  };
  client.on("error", onConnectionError);
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    transaction = true;
    await client.query("SELECT set_config('app.organization_id', $1, true)", [org]);
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
    // Preserve the native repository queries and decoders, but never provide
    // a real pool or permit a repository to acquire another connection.
    const db: Pick<Pool, "query" | "connect"> & { transactional: true } = {
      query: client.query.bind(client),
      connect(): never {
        throw new Error("Nested connection forbidden in bundle export snapshot");
      },
      transactional: true,
    };
    const result = await read(db);
    if (discard) throw new Error("Bundle read connection lost");
    const committed = await client.query("COMMIT");
    transaction = false;
    if (committed.command !== "COMMIT" || discard)
      throw new Error("Bundle read transaction not committed");
    return result;
  } catch (error) {
    if (transaction && !discard) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discard = true;
      }
    } else {
      discard = true;
    }
    throw error;
  } finally {
    client.removeListener("error", onConnectionError);
    client.release(discard);
  }
}
