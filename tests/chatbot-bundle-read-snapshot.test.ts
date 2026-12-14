import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";

function fixture(fail: string[] = []) {
  const statements: string[] = [];
  const releases: boolean[] = [];
  const client = Object.assign(new EventEmitter(), {
    async query(sql: string) {
      statements.push(sql);
      if (fail.includes(sql)) throw new Error(`Failed: ${sql}`);
      return { rows: [], command: sql === "COMMIT" ? "COMMIT" : "SELECT" };
    },
    release(discard: boolean) {
      releases.push(discard);
    },
  });
  // A minimal double for the connection capability, never production code.
  const pool = { connect: async () => client } as unknown as Pick<Pool, "connect">;
  return { pool, statements, releases, client };
}

describe("Bundle read transaction lifecycle", () => {
  it("binds queries to one connection, commits, and releases", async () => {
    const { pool, statements, releases } = fixture();
    const result = await withBundleReadSnapshot(pool, "tenant", async (db) => {
      expect(() => db.connect()).toThrow();
      await db.query("SELECT 1");
      return 42;
    });
    expect(result).toBe(42);
    expect(statements).toEqual([
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      "SELECT set_config('app.organization_id', $1, true)",
      "SET LOCAL statement_timeout = '10s'",
      "SET LOCAL idle_in_transaction_session_timeout = '30s'",
      "SELECT 1",
      "COMMIT",
    ]);
    expect(releases).toEqual([false]);
  });

  it("rolls back failed reads", async () => {
    const { pool, statements, releases } = fixture(["SELECT 1"]);
    await expect(
      withBundleReadSnapshot(pool, "tenant", async (db) => db.query("SELECT 1")),
    ).rejects.toThrow("Failed: SELECT 1");
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect(releases).toEqual([false]);
  });

  it("discards a connection whose rollback failed", async () => {
    const { pool, releases } = fixture(["SELECT 1", "ROLLBACK"]);
    await expect(
      withBundleReadSnapshot(pool, "tenant", async (db) => db.query("SELECT 1")),
    ).rejects.toThrow("Failed: SELECT 1");
    expect(releases).toEqual([true]);
  });

  it("never returns a document when commit fails", async () => {
    const { pool, statements, releases } = fixture(["COMMIT"]);
    await expect(withBundleReadSnapshot(pool, "tenant", async () => 42)).rejects.toThrow(
      "Failed: COMMIT",
    );
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect(releases).toEqual([false]);
  });

  it("discards a connection when transaction setup fails before BEGIN completes", async () => {
    const { pool, releases } = fixture(["BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"]);
    await expect(withBundleReadSnapshot(pool, "tenant", async () => 42)).rejects.toThrow();
    expect(releases).toEqual([true]);
  });

  it("discards a disconnected client while awaiting a reader", async () => {
    const { pool, client, statements, releases } = fixture();
    await expect(
      withBundleReadSnapshot(pool, "tenant", async () => {
        client.emit("error", new Error("Connection lost"));
        return 42;
      }),
    ).rejects.toThrow("Bundle read connection lost");
    expect(statements.includes("COMMIT")).toBe(false);
    expect(releases).toEqual([true]);
  });
});
