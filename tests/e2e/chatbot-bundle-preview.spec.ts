import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import example from "../../docs/examples/chatbot-bundle-hotel-v1.json";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

// Deliberately opt-in, local, disposable database only. The Next process must
// use this very database. Do not run against preprod or production.
const enabled = process.env.E2E_BUNDLE_PREVIEW === "1";
test.skip(!enabled, "E2E_BUNDLE_PREVIEW=1 requis");
test.describe.configure({ mode: "serial" });
let fixture: E2EFixture;
let pool: Pool;
let other: E2EFixture;

test.beforeAll(async () => {
  const url = e2eDatabaseUrl();
  if (
    process.env.DATABASE_URL !== url ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(e2eBaseUrl()).hostname)
  )
    throw new Error("Le serveur Next local doit utiliser la même base jetable E2E");
  pool = new Pool({ connectionString: url });
  fixture = await createChatbotFixture();
  other = await createChatbotFixture();
});
test.afterAll(async () => {
  await other?.cleanup();
  await fixture?.cleanup();
  await pool?.end();
});

function input() {
  // Nontrivial model/version/collection graph, without installed template or
  // AI requirements. No dependencies on the template catalog of the test host.
  const bundle = structuredClone(example);
  const page = bundle.chatbot.channels.page as {
    templateRef: string | null;
    privacyRef: string | null;
    params: Record<string, unknown>;
  };
  page.templateRef = null;
  page.privacyRef = null;
  page.params = {};
  bundle.dependencies.templates.length = 0;
  bundle.dependencies.privacyPolicies.length = 0;
  return {
    bundle: JSON.stringify(bundle),
    bindingOptions: { aiChoice: { mode: "inherit" } },
    dataOptions: { omitRecordRefs: ["chambre-standard", "chambre-suite"] },
    webhookOptions: { omitWebhookRefs: ["reservation-validation"] },
  };
}
async function state(org: string) {
  const { rows } = await pool.query(
    `SELECT
    (SELECT count(*) FROM chat_links WHERE organization_id=$1) AS links,
    (SELECT count(*) FROM fiche_collectes WHERE organization_id=$1) AS models,
    (SELECT count(*) FROM fiches WHERE organization_id=$1) AS records,
    (SELECT count(*) FROM webhook_endpoints WHERE organization_id=$1) AS hooks`,
    [org],
  );
  return rows[0];
}
async function content(org: string) {
  const { rows } = await pool.query(
    `SELECT
    (SELECT md5(string_agg(row_to_json(t)::text, '|' ORDER BY t.id)) FROM (SELECT * FROM chat_links WHERE organization_id=$1) t) AS links,
    (SELECT md5(string_agg(row_to_json(t)::text, '|' ORDER BY t.id)) FROM (SELECT * FROM fiche_collectes WHERE organization_id=$1) t) AS models,
    (SELECT md5(string_agg(row_to_json(t)::text, '|' ORDER BY t.id)) FROM (SELECT * FROM fiches WHERE organization_id=$1) t) AS records,
    (SELECT md5(string_agg(row_to_json(t)::text, '|' ORDER BY t.id)) FROM (SELECT * FROM webhook_endpoints WHERE organization_id=$1) t) AS hooks`,
    [org],
  );
  return rows[0];
}

test("HTTP réel : session, deux tenants, modèle/version, audit, aucune mutation métier", async ({
  request,
}) => {
  const before = await state(fixture.organizationId);
  const beforeOther = await state(other.organizationId);
  const beforeContent = await content(fixture.organizationId);
  const beforeOtherContent = await content(other.organizationId);
  const route = "/api/links/import/preview";
  expect((await request.post(route, { data: input() })).status()).toBe(401);
  const login = await request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(login.ok()).toBe(true);
  const res = await request.post(route, { data: input() });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const result = await res.json();
  expect(result.status).toBe("ready");
  expect(result.confirmation.proof).toMatch(/^[a-f0-9]{64}$/);
  expect(result.decisions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: "create_confined_model", action: "create" }),
      expect.objectContaining({ code: "create_historical_definition", action: "create" }),
    ]),
  );
  const audit = await pool.query(
    "SELECT organization_id, operation, outcome, http_status FROM chatbot_bundle_audit WHERE correlation_id=$1",
    [res.headers()["x-request-id"]],
  );
  expect(audit.rows).toEqual([
    {
      organization_id: fixture.organizationId,
      operation: "preview",
      outcome: "prepared",
      http_status: 200,
    },
  ]);
  expect(
    (
      await request.post(route, { data: { ...input(), organizationId: other.organizationId } })
    ).status(),
  ).toBe(400);
  const otherLogin = await request.post("/api/auth/login", {
    data: { email: other.adminEmail, password: other.adminPassword },
  });
  expect(otherLogin.ok()).toBe(true);
  const second = await request.post(route, { data: input() });
  expect(second.status()).toBe(200);
  const otherResult = await second.json();
  expect(otherResult.status).toBe("ready");
  expect(otherResult.planHash).not.toBe(result.planHash);
  expect(otherResult.confirmation.proof).not.toBe(result.confirmation.proof);
  expect(await state(fixture.organizationId)).toEqual(before);
  expect(await state(other.organizationId)).toEqual(beforeOther);
  expect(await content(fixture.organizationId)).toEqual(beforeContent);
  expect(await content(other.organizationId)).toEqual(beforeOtherContent);
});

test("HTTP réel : cross-site, tenant suspendu, révocation membership et session", async ({
  request,
}) => {
  const route = "/api/links/import/preview";
  const before = await content(other.organizationId);
  const beforeFirst = await content(fixture.organizationId);
  const login = await request.post("/api/auth/login", {
    data: { email: other.adminEmail, password: other.adminPassword },
  });
  expect(login.ok()).toBe(true);
  expect(
    (
      await request.post(route, {
        headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
        data: input(),
      })
    ).status(),
  ).toBe(403);
  await pool.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [
    other.organizationId,
  ]);
  expect((await request.post(route, { data: input() })).status()).toBe(403);
  await pool.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [
    other.organizationId,
  ]);
  const member = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    other.adminEmail,
  ]);
  const userId = member.rows[0]?.id;
  if (!userId) throw new Error("Admin E2E introuvable");
  await pool.query("DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2", [
    other.organizationId,
    userId,
  ]);
  expect((await request.post(route, { data: input() })).status()).toBe(403);
  expect(await content(other.organizationId)).toEqual(before);

  const firstLogin = await request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(firstLogin.ok()).toBe(true);
  const firstMember = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    fixture.adminEmail,
  ]);
  const firstId = firstMember.rows[0]?.id;
  if (!firstId) throw new Error("Admin E2E introuvable");
  await pool.query("DELETE FROM sessions WHERE user_id = $1", [firstId]);
  expect((await request.post(route, { data: input() })).status()).toBe(401);
  expect(await content(fixture.organizationId)).toEqual(beforeFirst);
});
test("HTTP réel : commit, lien inactif, audit et replay idempotent", async ({ request }) => {
  const login = await request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(login.ok()).toBe(true);
  const preview = await request.post("/api/links/import/preview", { data: input() });
  expect(preview.status()).toBe(200);
  const plan = await preview.json();
  expect(plan.status).toBe("ready");
  const idempotencyKey = randomUUID();
  const envelope = {
    ...input(),
    planHash: plan.planHash,
    confirmation: plan.confirmation,
    idempotencyKey,
    secretValues: [],
  };
  const commit = await request.post("/api/links/import", { data: envelope });
  expect(commit.status()).toBe(201);
  expect(commit.headers()["cache-control"]).toContain("no-store");
  const result = await commit.json();
  expect(result).toMatchObject({ replayed: false, counts: { modelsCreated: expect.any(Number) } });
  const link = await pool.query("SELECT actif, ai_provider_id FROM chat_links WHERE id=$1", [
    result.linkId,
  ]);
  expect(link.rows[0]).toEqual({ actif: false, ai_provider_id: null });
  const audit = await pool.query(
    "SELECT operation, outcome FROM chatbot_bundle_audit WHERE organization_id=$1 AND chat_link_id=$2 ORDER BY id",
    [fixture.organizationId, result.linkId],
  );
  expect(audit.rows).toEqual([{ operation: "import", outcome: "committed" }]);
  const replay = await request.post("/api/links/import", { data: envelope });
  expect(replay.status()).toBe(200);
  expect((await replay.json()).replayed).toBe(true);
  const count = await pool.query(
    "SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1",
    [fixture.organizationId],
  );
  expect(count.rows[0].n).toBe(2);
});
