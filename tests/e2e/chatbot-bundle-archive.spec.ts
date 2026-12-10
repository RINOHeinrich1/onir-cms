import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import example from "../../docs/examples/chatbot-bundle-inform-v1.json";
import { writeChatbotZip } from "../../src/infrastructure/archive/chatbot-bundle-zip";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_BUNDLE_ARCHIVE !== "1", "E2E_BUNDLE_ARCHIVE=1 requis");
let fixture: E2EFixture;
let pool: Pool;
test.beforeAll(async () => {
  if (process.env.DATABASE_URL !== e2eDatabaseUrl())
    throw new Error("Next local et base jetable identique requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  fixture = await createChatbotFixture();
});
test.afterAll(async () => {
  await fixture?.cleanup();
  await pool?.end();
});
function archive(metadata: unknown) {
  const zip = writeChatbotZip(new Map([["chatbot.json", Buffer.from(JSON.stringify(example))]]));
  const meta = Buffer.from(JSON.stringify(metadata));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(meta.length);
  return Buffer.concat([size, meta, zip]);
}
async function login(request: import("@playwright/test").APIRequestContext) {
  expect(
    (
      await request.post("/api/auth/login", {
        data: { email: fixture.adminEmail, password: fixture.adminPassword },
      })
    ).ok(),
  ).toBe(true);
}
const headers = { "content-type": "application/octet-stream", "x-onir-bundle-archive": "1" };
test("HTTP archive réel : preview, 201, replay 200 sans duplication", async ({ request }) => {
  await login(request);
  const before = (
    await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
      fixture.organizationId,
    ])
  ).rows[0].n;
  const preview = await request.post("/api/links/import/archive/preview", {
    headers,
    data: archive({
      dataOptions: { includeRecords: false },
      bindingOptions: {},
      webhookOptions: {},
    }),
  });
  expect(preview.status()).toBe(200);
  const plan = await preview.json();
  expect(plan.status).toBe("ready");
  expect(plan.confirmation.proof).toMatch(/^[a-f0-9]{64}$/);
  const key = randomUUID();
  const commit = await request.post("/api/links/import/archive", {
    headers,
    data: archive({
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
      dataOptions: { includeRecords: false },
      bindingOptions: {},
      webhookOptions: {},
    }),
  });
  expect(commit.status()).toBe(201);
  const result = await commit.json();
  expect(result.replayed).toBe(false);
  const row = await pool.query("SELECT actif FROM chat_links WHERE id=$1", [result.linkId]);
  expect(row.rows).toEqual([{ actif: false }]);
  expect(
    (
      await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
        fixture.organizationId,
      ])
    ).rows[0].n,
  ).toBe(before + 1);
  const replay = await request.post("/api/links/import/archive", {
    headers,
    data: archive({
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
      dataOptions: { includeRecords: false },
      bindingOptions: {},
      webhookOptions: {},
    }),
  });
  expect(replay.status()).toBe(200);
  expect((await replay.json()).replayed).toBe(true);
  expect(
    (
      await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
        fixture.organizationId,
      ])
    ).rows[0].n,
  ).toBe(before + 1);
});
