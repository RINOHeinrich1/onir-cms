import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import {
  SearchReadBudget,
  safeReadError,
  withSearchReadTransaction,
} from "@/infrastructure/db/search-v2/read-budget";

const tenant = "tenant-a";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture() {
  const calls: string[] = [];
  const releases: (boolean | undefined)[] = [];
  const client = {
    async query(text: string) {
      calls.push(text);
      return { rows: [], rowCount: 0 };
    },
    release(destroy?: boolean) {
      releases.push(destroy);
    },
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return { pool, client, calls, releases };
}
async function code(fn: () => Promise<unknown>) {
  try {
    await fn();
    return "OK";
  } catch (error) {
    return safeReadError(error);
  }
}

describe("Search V2: budgets et transactions", () => {
  it("ouvre une transaction READ ONLY et libère après COMMIT", async () => {
    const f = fixture();
    await withSearchReadTransaction(f.pool, tenant, performance.now() + 1000, undefined, (tx) =>
      tx.query("SELECT 1"),
    );
    expect(f.calls[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(f.calls.some((call) => call.includes("app.organization_id"))).toBe(true);
    expect(f.calls.at(-1)).toBe("COMMIT");
    expect(f.releases).toEqual([undefined]);
  });
  it("rollback avant de recycler une connexion après une erreur SQL", async () => {
    const f = fixture();
    expect(
      await code(() =>
        withSearchReadTransaction(f.pool, tenant, performance.now() + 1000, undefined, async () => {
          throw Object.assign(new Error("sensitive details"), { code: "57014" });
        }),
      ),
    ).toBe("TIMEOUT");
    expect(f.calls.at(-1)).toBe("ROLLBACK");
    expect(f.releases).toEqual([undefined]);
  });
  it("détruit une connexion active en cas d'annulation", async () => {
    const f = fixture();
    const controller = new AbortController();
    const started = deferred<void>();
    const pending = deferred<{ rows: never[]; rowCount: number }>();
    const normal = f.client.query;
    f.client.query = async (sql) => {
      if (sql !== "SELECT slow") return normal(sql);
      started.resolve();
      return pending.promise;
    };
    const result = code(() =>
      withSearchReadTransaction(f.pool, tenant, performance.now() + 1000, controller.signal, (tx) =>
        tx.query("SELECT slow"),
      ),
    );
    await started.promise;
    controller.abort();
    expect(await result).toBe("ABORTED");
    expect(f.releases).toEqual([true]);
    pending.resolve({ rows: [], rowCount: 0 });
  });
  it("libère une acquisition tardive sans lancer de SQL", async () => {
    const f = fixture();
    const late = deferred<typeof f.client>();
    const controller = new AbortController();
    const pool = { connect: () => late.promise } as unknown as Pool;
    const result = code(() =>
      withSearchReadTransaction(pool, tenant, performance.now() + 1000, controller.signal, (tx) =>
        tx.query("SELECT 1"),
      ),
    );
    controller.abort();
    expect(await result).toBe("ABORTED");
    late.resolve(f.client);
    await late.promise;
    await Promise.resolve();
    expect(f.calls).toEqual([]);
    expect(f.releases).toEqual([undefined]);
  });
  it("partage le quota de huit requêtes entre deux phases", async () => {
    const budget = new SearchReadBudget();
    await budget.phase(4, async () => undefined);
    await budget.phase(4, async () => undefined);
    expect(await code(() => budget.phase(1, async () => undefined))).toBe("INVALID_BUDGET");
  });
  it("interdit des phases concurrentes pour un même tour", async () => {
    const budget = new SearchReadBudget();
    const pending = deferred<void>();
    const phase = budget.phase(1, () => pending.promise);
    expect(await code(() => budget.phase(1, async () => undefined))).toBe("BUSY");
    pending.resolve();
    await phase;
  });
  it("partage le plafond de connexions par organisation entre lecteurs", async () => {
    const f = fixture();
    const held = deferred<void>();
    const run = () =>
      withSearchReadTransaction(
        f.pool,
        tenant,
        performance.now() + 1000,
        undefined,
        () => held.promise,
      );
    const a = run();
    const b = run();
    expect(await code(run)).toBe("BUSY");
    held.resolve();
    await Promise.all([a, b]);
  });
});
