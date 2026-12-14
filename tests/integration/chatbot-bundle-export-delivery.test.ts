import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import { recordBundleExportAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let org: string;
let actorId: string;
beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Bundle delivery");
  actorId = await makeUser(pool, "bundle-delivery@example.test");
});
afterAll(async () => {
  await pool?.end();
});

describe("Bundle export permit and audit PostgreSQL", () => {
  it("blocks a second session for the same tenant, releases on completion", async () => {
    await withBundleExportPermit(pool, org, async () => {
      await expect(withBundleExportPermit(pool, org, async () => true)).rejects.toMatchObject({
        status: 503,
      });
    });
    expect(await withBundleExportPermit(pool, org, async () => true)).toBe(true);
  });
  it("honors a global lock held on an independent SQL session", async () => {
    const other = await pool.connect();
    try {
      await other.query("SELECT pg_advisory_lock(175022, 0), pg_advisory_lock(175022, 1)");
      await expect(withBundleExportPermit(pool, org, async () => true)).rejects.toMatchObject({
        status: 503,
      });
    } finally {
      other.release(true);
    }
    expect(await withBundleExportPermit(pool, org, async () => true)).toBe(true);
  });
  it("releases locks after failed export", async () => {
    await expect(
      withBundleExportPermit(pool, org, async () => {
        throw new Error("failed");
      }),
    ).rejects.toThrow("failed");
    expect(await withBundleExportPermit(pool, org, async () => true)).toBe(true);
  });
  it("persists only the typed audit metadata", async () => {
    const correlationId = randomUUID();
    await recordBundleExportAudit(pool, {
      actorId,
      organizationId: org,
      linkId: null,
      correlationId,
      outcome: "denied",
      status: 403,
      includeRecords: true,
      includeAssets: false,
      includeRecordAssets: false,
      includeAiPreference: false,
      includeWebhooks: false,
      recordCount: 0,
      assetCount: 0,
    });
    const { rows } = await pool.query(
      "SELECT * FROM chatbot_bundle_audit WHERE organization_id = $1 AND correlation_id = $2",
      [org, correlationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: actorId,
      chat_link_id: null,
      operation: "export",
      outcome: "denied",
      http_status: 403,
    });
  });
});
