import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { defaultChatbotDataSelection } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { readBundleArchive } from "@/infrastructure/chatbot-bundle/archive-transport";
import { exportChatbotSnapshot } from "@/infrastructure/chatbot-bundle/export-snapshot";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { readChatLinkForBundle } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let actor: Actor;
let foreignOrg: string;
let linkId: string;
const options = { acknowledgeSensitiveContent: true, includeWebhooks: false };
function unexpectedStorage(): never {
  throw new Error("No storage access expected");
}

beforeAll(async () => {
  pool = await setupDb();
  const organizationId = await makeOrganization(pool, "Bundle snapshot A");
  foreignOrg = await makeOrganization(pool, "Bundle snapshot B");
  actor = {
    id: await makeUser(pool, "bundle-snapshot@example.test"),
    organizationId,
    role: "admin",
    isSuperAdmin: false,
  };
  const result = await pool.query<{ id: string }>(
    `INSERT INTO chat_links
       (token_hash, type, label, organization_id, token_reset_mode,
        token_reset_days, tokens_used, token_period_started_at)
     VALUES ($1, 'standard', 'Initial', $2, 'duration', 1, 123, now() - interval '3 days')
     RETURNING id`,
    [randomUUID(), organizationId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("Missing test link");
  linkId = row.id;
  await pgChatbotConfigRepository(pool, { bypassCache: true }).createVersion(
    organizationId,
    linkId,
    {
      behaviorMode: "expert",
      mission: "inform",
      informationSources: {
        ...defaultChatbotInformationSources(),
        dataSources: { models: {} },
      },
      systemPrompt: "Répondre simplement aux questions.",
      simple: {
        role: "",
        objective: "",
        language: { mode: "auto" },
        tone: "",
        guardrails: [],
        extraInstructions: "",
      },
      fiches: [],
      dataSelection: defaultChatbotDataSelection(),
    },
    actor.id,
  );
});

afterAll(async () => {
  await pool?.end();
});

describe("Bundle export read snapshot", () => {
  it("keeps the same snapshot across concurrent link changes", async () => {
    const org = actor.organizationId ?? "";
    await withBundleReadSnapshot(pool, org, async (db) => {
      const mode = await db.query<{ isolation: string; readonly: string; tenant: string }>(
        `SELECT current_setting('transaction_isolation') AS isolation,
                current_setting('transaction_read_only') AS readonly,
                current_setting('app.organization_id') AS tenant`,
      );
      expect(mode.rows[0]).toEqual({ isolation: "repeatable read", readonly: "on", tenant: org });
      expect((await readChatLinkForBundle(db, org, linkId))?.label).toBe("Initial");
      await pool.query("UPDATE chat_links SET label = 'Changed' WHERE id = $1", [linkId]);
      expect((await readChatLinkForBundle(db, org, linkId))?.label).toBe("Initial");
      expect(() => db.connect()).toThrow();
    });
    expect((await readChatLinkForBundle(pool, org, linkId))?.label).toBe("Changed");
  });

  it("rejects writes and releases the connection after rollback", async () => {
    const org = actor.organizationId ?? "";
    await expect(
      withBundleReadSnapshot(pool, org, async (db) => {
        await db.query("UPDATE chat_links SET label = 'Forbidden' WHERE id = $1", [linkId]);
      }),
    ).rejects.toMatchObject({ code: "25006" });
    await withBundleReadSnapshot(pool, org, async (db) => {
      expect((await readChatLinkForBundle(db, org, linkId))?.label).not.toBe("Forbidden");
    });
  });

  it("exports a real configuration without resetting expired token counters", async () => {
    const result = await exportChatbotSnapshot(pool, actor, linkId, options, unexpectedStorage);
    expect(JSON.parse(result.text).format).toBe("onir.chatbot-bundle");
    expect(result.recordCount).toBe(0);
    expect(result.assetCount).toBe(0);
    const quota = await pool.query<{ tokens_used: string }>(
      "SELECT tokens_used FROM chat_links WHERE id = $1",
      [linkId],
    );
    expect(Number(quota.rows[0]?.tokens_used)).toBe(123);
  });

  it("exports the same configuration in an archive without reading storage unnecessarily", async () => {
    const result = await exportChatbotSnapshot(
      pool,
      actor,
      linkId,
      options,
      unexpectedStorage,
      "archive",
    );
    if (!("archive" in result) || result.archive === undefined) throw new Error("Archive missing");
    const archive = Buffer.from(result.archive as Uint8Array);
    const reopened = readBundleArchive(archive);
    expect(reopened.text).toBe(result.text);
    expect(reopened.supplied.size).toBe(0);
  });
  it("denies foreign tenant and invalid permissions before exporting", async () => {
    await expect(
      exportChatbotSnapshot(
        pool,
        { ...actor, organizationId: foreignOrg },
        linkId,
        options,
        unexpectedStorage,
      ),
    ).rejects.toMatchObject({ status: 404 });
    const noConnection = { connect: unexpectedStorage };
    await expect(
      exportChatbotSnapshot(
        noConnection,
        { ...actor, role: "lecteur" },
        linkId,
        options,
        unexpectedStorage,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      exportChatbotSnapshot(noConnection, actor, "not-a-uuid", options, unexpectedStorage),
    ).rejects.toMatchObject({ status: 404 });
  });
});
