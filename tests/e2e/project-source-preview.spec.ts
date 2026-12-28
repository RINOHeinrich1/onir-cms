import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import { makeSourceDbFixture } from "../helpers/project-source-db";
import { projectSourceFixture } from "../helpers/project-sources";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C2B !== "1", "E2E_UI05C2B=1 requis");
const resolve = "/api/project-bundles/resolve";
const suffix = randomBytes(5).toString("hex");
let pool: Pool;
let a: string, b: string;
type Role = "admin" | "marketeur" | "lecteur";
let adminCookie: string, readerCookie: string, otherCookie: string;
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
  return loginAs(email, password);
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
    db.pathname !== "/onir_ui05c2b_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C2B_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C2-B requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  const pilot = process.env.UI05C2B_PILOT_ORG;
  if (!pilot || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pilot))
    throw Error("UI05C2B_PILOT_ORG must be a fresh UUID");
  await pool.query("INSERT INTO organizations (id,name) VALUES ($1,$2)", [
    pilot,
    `Source A ${suffix}`,
  ]);
  a = pilot;
  b = await org(`Source B ${suffix}`);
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

async function preview(cookie: string, body: unknown) {
  const response = await call(resolve, cookie, "POST", body);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const result = (await response.json()) as { ok: boolean; preview: ProjectResolutionPreview };
  expect(result.ok).toBe(true);
  expect(result.preview.readyToProvision).toBe(false);
  expect(result.preview).not.toHaveProperty("planHash");
  return result.preview;
}

test("Sources réelles : mapping explicite, ACL et pilote Search par organisation sans lecture métier", async () => {
  const f = await makeSourceDbFixture(pool, a, b);
  const body = projectSourceFixture(f.modelA, f.foreignRow);
  expect((await call(resolve, undefined, "POST", body)).status).toBe(401);
  expect((await call(resolve, readerCookie, "POST", body)).status).toBe(403);
  expect((await call(resolve, adminCookie, "POST", { ...body, organizationId: b })).status).toBe(
    400,
  );
  const before = await f.counters(),
    facts = await f.nativeFacts();
  const pa = await preview(adminCookie, body),
    pb = await preview(otherCookie, body);
  expect(pa.models[0]?.policy.access).toBe("reuse_acl_review");
  expect(pa.sources.models[0]).toMatchObject({
    state: "review",
    mode: "selected",
    recordRefs: [f.foreignRow],
  });
  expect(pa.sources.records[0]?.state).toBe("mapping_required");
  expect(pb.sources.models[0]?.state).toBe("blocked");
  expect(pb.diagnostics.map((d) => d.code)).toContain(
    "source_advanced_retrieval_pilot_unavailable",
  );
  for (const p of [pa, pb]) {
    expect(JSON.stringify(p)).not.toContain("PRIVATE_TENANT_B_C2B");
    for (const id of [f.modelA.id, f.modelB.id, f.linkA, f.linkA2, f.linkB])
      expect(JSON.stringify(p)).not.toContain(id);
  }
  expect(await f.counters()).toEqual(before);
  expect(await f.nativeFacts()).toEqual(facts);
  await f.changeAcl();
  const afterFixture = await f.nativeFacts();
  expect((await preview(adminCookie, body)).previewHash).not.toBe(pa.previewHash);
  expect(await preview(otherCookie, body)).toEqual(pb);
  expect(await f.counters()).toEqual(before);
  expect(await f.nativeFacts()).toEqual(afterFixture);
});
