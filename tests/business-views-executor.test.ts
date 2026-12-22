import type { Pool, PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { CompiledBusinessView } from "@/infrastructure/db/business-views/compile-business-view";
import { pgBusinessViewExecutor } from "@/infrastructure/db/business-views/readonly-executor";

const compiled: CompiledBusinessView = {
  sql: "SELECT 1 AS total",
  params: [{ name: "__org", type: "uuid", value: "org-1" }],
  outputColumns: [{ alias: "total", type: "number" }],
  referencedModels: ["mdl"],
  referencedFields: [],
  modelVersions: { mdl: 1 },
  planHash: "sha256:plan",
  sqlHash: "sha256:sql",
  dslVersion: 1,
  compilerVersion: "1.0.0",
  sourceMode: "jsonb",
};

function fakePool(queryResult: unknown = { rows: [[42]] }): {
  pool: Pool;
  client: { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
} {
  const client = {
    query: vi.fn(async (arg: unknown) => {
      if (typeof arg === "string" && arg.startsWith("SELECT 1")) return queryResult;
      if (typeof arg === "object" && arg !== null) return queryResult;
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = { connect: vi.fn(async () => client as unknown as PoolClient) } as unknown as Pool;
  return { pool, client };
}

describe("Business Views readonly executor", () => {
  it("exécute en transaction READ ONLY avec scope organisation et retourne le JSON canonique", async () => {
    const { pool, client } = fakePool({ rows: [[42]] });
    const executor = pgBusinessViewExecutor(pool);
    const result = await executor.execute({
      organizationId: "org-1",
      sql: compiled.sql,
      compiled,
      parameters: {},
      maxRows: 10,
    });
    expect(result.status).toBe("ok");
    if (result.status === "error") return;
    expect(result.rows).toEqual([[42]]);
    expect(result.columns).toEqual([{ key: "total", type: "number" }]);
    expect(client.query.mock.calls[0]?.[0]).toBe("BEGIN TRANSACTION READ ONLY");
    expect(client.query.mock.calls.some((call) => String(call[0]).startsWith("SET LOCAL"))).toBe(
      false,
    );
    expect(
      client.query.mock.calls.some((call) =>
        String(call[0]).includes("set_config('statement_timeout'"),
      ),
    ).toBe(true);
    expect(
      client.query.mock.calls.some((call) => String(call[0]).includes("set_config('lock_timeout'")),
    ).toBe(true);
    expect(client.query.mock.calls.some((call) => String(call[0]).includes("set_config"))).toBe(
      true,
    );
    expect(client.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("refuse tout SQL qui n'est pas un SELECT en lecture seule", async () => {
    const { pool } = fakePool();
    const executor = pgBusinessViewExecutor(pool);
    for (const sql of [
      "DELETE FROM fiches",
      "SELECT 1; DROP TABLE fiches",
      "UPDATE fiches SET data='{}'",
    ]) {
      const result = await executor.execute({
        organizationId: "org-1",
        sql,
        compiled,
        parameters: {},
        maxRows: 10,
      });
      expect(result.status).toBe("error");
      if (result.status === "error") expect(result.code).toBe("SQL_FORBIDDEN");
    }
  });

  it("retourne une erreur propre en cas d'échec SQL", async () => {
    const client = {
      query: vi.fn(async (arg: unknown) => {
        if (typeof arg === "object" && arg !== null) {
          const error = Object.assign(new Error("timeout"), { code: "57014" });
          throw error;
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client as unknown as PoolClient) } as unknown as Pool;
    const executor = pgBusinessViewExecutor(pool);
    const result = await executor.execute({
      organizationId: "org-1",
      sql: compiled.sql,
      compiled,
      parameters: {},
      maxRows: 10,
    });
    expect(result.status).toBe("error");
    if (result.status === "error") expect(result.code).toBe("EXECUTION_TIMEOUT");
  });

  it("lie les paramètres structurés (LIMIT, multi) aux placeholders SQL", async () => {
    const { pool, client } = fakePool({ rows: [["paid"], ["pending"]] });
    const compiledArray: CompiledBusinessView = {
      ...compiled,
      sql: "SELECT statut FROM clients WHERE statut IN ($1::text, $2::text) LIMIT $3",
      params: [
        { name: "__in_statuts_1", type: "string", value: "paid" },
        { name: "__in_statuts_2", type: "string", value: "pending" },
        { name: "n", type: "number", value: 5 },
      ],
    };
    const executor = pgBusinessViewExecutor(pool);
    const result = await executor.execute({
      organizationId: "org-1",
      sql: compiledArray.sql,
      compiled: compiledArray,
      parameters: {},
      maxRows: 10,
    });
    expect(result.status).toBe("ok");
    const objectCall = client.query.mock.calls.find(
      (call) => typeof call[0] === "object" && call[0] !== null,
    );
    expect(objectCall?.[0]).toMatchObject({
      text: compiledArray.sql,
      values: ["paid", "pending", 5],
    });
  });
});
