import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgChatbotBundleCapacityReader } from "@/infrastructure/db/chatbot-bundle-capacity-reader";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let orgA: string;
let orgB: string;
let orgSuspended: string;

async function link(org: string, tokensUsed = 0): Promise<void> {
  await pool.query(
    `INSERT INTO chat_links (token_hash, type, label, organization_id, tokens_used)
     VALUES ($1, 'standard', 'Capacity', $2, $3)`,
    [randomUUID(), org, tokensUsed],
  );
}

beforeAll(async () => {
  pool = await setupDb();
  orgA = await makeOrganization(pool, "Capacity A");
  orgB = await makeOrganization(pool, "Capacity B");
  orgSuspended = await makeOrganization(pool, "Capacity suspended");
  await pool.query("UPDATE organizations SET max_chatbots = 3 WHERE id = $1", [orgA]);
  await pool.query("UPDATE organizations SET max_chatbots = NULL WHERE id = $1", [orgB]);
  await pool.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [orgSuspended]);
  await link(orgA, 123);
  await link(orgA, 456);
  await link(orgSuspended, 999);
});

afterAll(async () => {
  if (pool) await pool.end();
});

describe("B03.C3 bundle capacity reader", () => {
  it("counts links per tenant and respects exhausted, unlimited and suspended organizations", async () => {
    const reader = pgChatbotBundleCapacityReader(pool);
    expect(await reader.read(orgA)).toEqual({ maxChatbots: 3, chatbotsCount: 2 });
    expect(await reader.read(orgB)).toEqual({ maxChatbots: null, chatbotsCount: 0 });
    expect(await reader.read(orgSuspended)).toBeNull();
    const values = await pool.query<{ tokens_used: string }>(
      "SELECT tokens_used FROM chat_links WHERE organization_id = $1 ORDER BY token_hash",
      [orgA],
    );
    expect(values.rows.map((row) => Number(row.tokens_used)).sort()).toEqual([123, 456]);
  });

  it("does not write or reset counters while reading capacity", async () => {
    const before = await pool.query("SELECT id, tokens_used FROM chat_links ORDER BY id");
    await pgChatbotBundleCapacityReader(pool).read(orgA);
    const after = await pool.query("SELECT id, tokens_used FROM chat_links ORDER BY id");
    expect(after.rows).toEqual(before.rows);
  });
});
