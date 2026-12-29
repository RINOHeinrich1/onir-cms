import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectDecisionDraft } from "../../src/domain/project-bundle/decision-draft";
import type { ProjectResolutionPlan } from "../../src/domain/project-bundle/final-plan";
import { verifyProjectPlanReceipt } from "../../src/infrastructure/project-bundle/plan-receipt";
import { hashSessionToken } from "../../src/lib/session-token";
import { finalPlanSideEffects } from "../helpers/project-final-plan-db";
import { functionalChoices } from "../helpers/project-functional";
import { archiveOf, png } from "../helpers/project-operational-resolution";
import { makeB3DbFixture } from "../helpers/project-operational-resolution-db";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C3C !== "1", "E2E_UI05C3C=1 requis");
const endpoint = "/api/project-bundles/plan/final";
const suffix = randomBytes(5).toString("hex");
let pool: Pool;
let a: string, b: string, c: string;
type Role = "admin" | "marketeur" | "lecteur";
let secondAdminCookie: string;
let adminCookie: string,
  readerCookie: string,
  otherCookie: string,
  thirdCookie: string,
  marketerCookie: string;
const users: string[] = [];
async function org(name: string) {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO organizations(name) VALUES ($1) RETURNING id",
    [name],
  );
  if (!rows[0]) throw new Error("org");
  return rows[0].id;
}
async function member(role: Role, organizationId: string) {
  const password = `${randomBytes(24).toString("hex")}A!1`;
  const salt = randomBytes(16);
  const hash = `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`;
  const email = `catalog-${role}-${randomBytes(8).toString("hex")}@example.test`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email,password_hash,role,must_change_password,actif,is_super_admin,last_active_organization_id)
    VALUES ($1,$2,$3,false,true,$4,$5) RETURNING id`,
    [email, hash, role, false, organizationId],
  );
  if (!rows[0]) throw new Error("user");
  const id = rows[0].id;
  users.push(id);
  await pool.query(
    "INSERT INTO organization_members (organization_id,user_id,role,created_by) VALUES ($1,$2,$3,$2)",
    [organizationId, id, role],
  );
  const cookie = await loginAs(email, password);
  if (role === "admin" && organizationId === a) secondAdminCookie = await loginAs(email, password);
  return cookie;
}
async function call(path: string, cookie?: string, method = "GET", body?: unknown) {
  const headers = new Headers(cookie ? { cookie } : {});
  if (body !== undefined && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  return fetch(e2eBaseUrl() + path, {
    method,
    headers,
    body: body === undefined ? null : body instanceof FormData ? body : JSON.stringify(body),
    redirect: "manual",
  });
}
test.beforeAll(async () => {
  const db = new URL(e2eDatabaseUrl()),
    web = new URL(e2eBaseUrl());
  const local = (u: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (
    !local(db) ||
    !local(web) ||
    db.pathname !== "/onir_ui05c3c_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C3C_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C3-C requis");
  if (
    process.env.STORAGE_DRIVER !== "disk" ||
    !/^\/tmp\/onir-ui05c3c-[A-Za-z0-9_-]+$/.test(process.env.MEDIA_DIR ?? "") ||
    process.env.BUNDLE_ARCHIVE_IMPORT_ENABLED !== "1"
  )
    throw Error("Stockage disque local dédié + flag archive requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  a = await org(`Functional A ${suffix}`);
  b = await org(`Functional B ${suffix}`);
  c = await org(`Functional C ${suffix}`);
  thirdCookie = await member("admin", c);
  marketerCookie = await member("marketeur", a);
  adminCookie = await member("admin", a);
  readerCookie = await member("lecteur", a);
  otherCookie = await member("admin", b);
});
test.afterAll(async () => {
  if (pool) {
    // All catalogue, assets and tenant fixtures remain in the disposable DB
    // until the executor archives the evidence and destroys the DB/storage.
    if (users.length) {
      await pool.query("DELETE FROM sessions WHERE user_id=ANY($1::uuid[])", [users]);
      await pool.query(
        "UPDATE users SET actif=false,is_super_admin=false WHERE id=ANY($1::uuid[])",
        [users],
      );
    }
    await pool.end();
  }
});

async function binary(cookie: string, archive: Buffer, metadata: unknown) {
  const json = Buffer.from(JSON.stringify(metadata)),
    header = Buffer.alloc(4);
  header.writeUInt32BE(json.length);
  return fetch(e2eBaseUrl() + endpoint, {
    method: "POST",
    headers: { cookie, "Content-Type": "application/octet-stream", "x-onir-bundle-archive": "1" },
    body: Buffer.concat([header, json, archive]),
    redirect: "manual",
  });
}
async function inspect(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const data = (await response.json()) as {
    ok: true;
    draft: ProjectDecisionDraft;
    plan: ProjectResolutionPlan;
  };
  expect(data.ok).toBe(true);
  expect(Object.keys(data).sort()).toEqual(["draft", "ok", "plan"]);
  return data;
}
async function refusal(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const text = await response.text();
  expect(/"proof"|"confirmation"|"expiresAt"/.test(text)).toBe(false);
}
test("C3-C HTTP: fresh explicit confirmation, both ready and deferred, session binding, corruption and zero writes", async () => {
  const dir = process.env.MEDIA_DIR,
    secret = process.env.SESSION_SECRET;
  if (!dir || !secret || process.env.CONFIG_MASTER_KEY)
    throw Error("Recette locale avec SESSION_SECRET dédiée commune requise");
  const f = await makeB3DbFixture(pool, a, b, c, dir);
  const bundle = f.bundle;
  bundle.spec.project.channels.page.identificationMode = "registered";
  Object.assign(bundle.spec.project.registration, {
    approvalRequired: true,
    twoFactorRequired: true,
    profileModelRef: bundle.spec.dependencies.models[0].ref,
  });
  const request = { bundle, choices: [] };
  const archive = archiveOf(bundle);
  await refusal(await call(endpoint, undefined, "POST", request), 401);
  await refusal(await call(endpoint, readerCookie, "POST", request), 403);
  for (const key of [
    "organizationId",
    "secretValues",
    "operationalHash",
    "targetId",
    "planHash",
    "proof",
  ])
    await refusal(await call(endpoint, adminCookie, "POST", { ...request, [key]: b }), 400);
  const initial = await inspect(await call(endpoint, adminCookie, "POST", request));
  expect(initial.plan.status).toBe("choices_required");
  expect("planHash" in initial.plan).toBe(false);
  const meta = { choices: functionalChoices(initial.draft), basisHash: initial.draft.basisHash };
  const counts = await f.counts(),
    facts = await f.facts();
  const sideEffects = await finalPlanSideEffects(pool, dir);
  const review = await inspect(await binary(adminCookie, archive, meta));
  if (review.plan.status !== "confirmation_required") throw Error("Expected confirmable review");
  expect(review.plan.readyToProvision).toBe(false);
  expect("confirmation" in review.plan).toBe(false);
  expect(review.plan.registration).toEqual(bundle.spec.project.registration);
  expect(review.plan.channels.page.identificationMode).toBe("registered");
  expect(review.plan.requiredSecretRefs.length).toBeGreaterThan(0);
  expect(review.plan.operations.some((o) => o.action === "create_webhook_disabled")).toBe(true);
  const confirm = { ...meta, confirmPlanHash: review.plan.planHash };
  await refusal(await binary(otherCookie, archive, confirm), 409);
  await refusal(await binary(marketerCookie, archive, confirm), 409);
  expect(adminCookie !== secondAdminCookie).toBe(true);
  // Same user, same role, same organization, different real login.
  await refusal(await binary(secondAdminCookie, archive, confirm), 409);
  await refusal(
    await binary(adminCookie, archive, { ...meta, confirmPlanHash: `sha256:${"f".repeat(64)}` }),
    409,
  );
  await refusal(await binary(adminCookie, archive, { ...confirm, secretValues: ["bad"] }), 400);
  const json = await inspect(await call(endpoint, adminCookie, "POST", { ...meta, bundle }));
  expect(json.plan.status).toBe("resolution_required");
  await refusal(await call(endpoint, adminCookie, "POST", { ...confirm, bundle }), 409);
  const bad = Buffer.from(png);
  bad.writeUInt8(bad.readUInt8(bad.length - 1) ^ 1, bad.length - 1);
  await refusal(
    await binary(adminCookie, archiveOf(bundle, [["assets/logo.png", bad]]), confirm),
    400,
  );
  await f.corrupt();
  await refusal(await binary(adminCookie, archive, confirm), 409);
  await f.restore();
  expect(await inspect(await binary(adminCookie, archive, meta))).toEqual(review);
  const confirmed = await inspect(await binary(adminCookie, archive, confirm));
  if (confirmed.plan.status !== "confirmed_requires_secrets")
    throw Error("Expected deferred receipt");
  expect(confirmed.plan.readyToProvision).toBe(false);
  const token = adminCookie
    .split(/;\s*/)
    .find((s) => s.startsWith("onirtech_session="))
    ?.slice("onirtech_session=".length);
  if (!token) throw Error("Missing session cookie");
  const {
    rows: [session],
  } = await pool.query("SELECT id,user_id FROM sessions WHERE token_hash=$1", [
    hashSessionToken(token),
  ]);
  if (!session) throw Error("Missing fixture session");
  const context = {
    actor: { id: session.user_id, organizationId: a, role: "admin" as const, isSuperAdmin: false },
    sessionId: session.id,
    planHash: review.plan.planHash,
  };
  expect(verifyProjectPlanReceipt(secret, context, confirmed.plan.confirmation)).toBe(true);
  const ms = Date.parse(confirmed.plan.confirmation.expiresAt) - Date.now();
  expect(ms > 0 && ms <= 600000).toBe(true);
  // A second independent Spec without deferred webhook slots is eligible.
  const noSlots = structuredClone(bundle);
  noSlots.spec.webhooks = [];
  noSlots.spec.dependencies.secrets = [];
  const simpler = await inspect(
    await call(endpoint, adminCookie, "POST", { bundle: noSlots, choices: [] }),
  );
  const simplerMeta = {
    basisHash: simpler.draft.basisHash,
    choices: functionalChoices(simpler.draft),
  };
  const simplerArchive = archiveOf(noSlots);
  const simplerReview = await inspect(await binary(adminCookie, simplerArchive, simplerMeta));
  if (simplerReview.plan.status !== "confirmation_required") throw Error("simpler review");
  const ready = await inspect(
    await binary(adminCookie, simplerArchive, {
      ...simplerMeta,
      confirmPlanHash: simplerReview.plan.planHash,
    }),
  );
  if (ready.plan.status !== "ready") throw Error("Expected ready receipt");
  expect(ready.plan.readyToProvision).toBe(true);
  expect(ready.plan.requiredSecretRefs).toEqual([]);
  expect(
    verifyProjectPlanReceipt(
      secret,
      { ...context, planHash: simplerReview.plan.planHash },
      ready.plan.confirmation,
    ),
  ).toBe(true);
  expect((await inspect(await call(endpoint, thirdCookie, "POST", request))).plan.status).toBe(
    "blocked",
  );
  for (const v of f.privateValues) expect(JSON.stringify(confirmed).includes(v)).toBe(false);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  expect(
    JSON.stringify(await finalPlanSideEffects(pool, dir)) === JSON.stringify(sideEffects),
  ).toBe(true);
  await pool.query("DELETE FROM sessions WHERE id=$1", [session.id]);
  await refusal(await binary(adminCookie, archive, confirm), 401);
  await f.setPrivate();
  const other = await inspect(await call(endpoint, otherCookie, "POST", request));
  for (const v of f.privateValues) expect(JSON.stringify(other).includes(v)).toBe(false);
  expect(other.plan.status).not.toBe("confirmation_required");
});
