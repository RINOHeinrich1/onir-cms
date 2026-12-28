import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import { makeOperationalDbFixture } from "../helpers/project-operational-db";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C2D !== "1", "E2E_UI05C2D=1 requis");
const resolve = "/api/project-bundles/resolve";
const suffix = randomBytes(5).toString("hex");
let pool: Pool;
let a: string, b: string, c: string;
type Role = "admin" | "marketeur" | "lecteur";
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
    db.pathname !== "/onir_ui05c2d_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C2D_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C2-D requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  a = await org(`Operational A ${suffix}`);
  b = await org(`Operational B ${suffix}`);
  c = await org(`Operational C ${suffix}`);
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

test("Déclarations opérationnelles : routes locales, aucun envoi ou débit", async () => {
  const f = await makeOperationalDbFixture(pool, a, b, c);
  expect((await call(resolve, undefined, "POST", f.body)).status).toBe(401);
  expect((await call(resolve, readerCookie, "POST", f.body)).status).toBe(403);
  expect((await call(resolve, adminCookie, "POST", { ...f.body, organizationId: b })).status).toBe(
    400,
  );
  const counts = await f.counts(),
    facts = await f.facts();
  const pa = await preview(adminCookie, f.body),
    pb = await preview(otherCookie, f.body),
    pc = await preview(thirdCookie, f.body);
  expect(pa.operational.ai.state).toBe("blocked");
  expect(pa.operational.ai.response).toEqual({ source: "usage_cluster", state: "review" });
  expect(pa.operational.ai.assistant.state).toBe("review");
  expect(pb.operational.ai.state).toBe("exact_review");
  expect(pb.operational.storage.state).toBe("blocked");
  expect(pa.operational.storage.state).toBe("minimum_review");
  expect(pc.operational.ai.response.source).toBe("unconfigured");
  expect(pc.operational.capacity).toBe("blocked");
  expect(pa.operational.assets[0]?.state).toBe("bytes_required");
  expect(pa.operational.webhooks[0]).toMatchObject({
    activation: "disabled_only",
    state: "secrets_required",
  });
  expect(pa.operational.secrets[0]?.state).toBe("value_required");
  const marketer = await preview(marketerCookie, f.body);
  expect(marketer.operational.webhooks[0]?.state).toBe("blocked");
  for (const p of [pa, pb, pc, marketer])
    for (const value of f.privateValues) expect(JSON.stringify(p)).not.toContain(value);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.grant();
  const changed = await preview(adminCookie, f.body);
  expect(changed.operational.ai.state).toBe("exact_review");
  expect(changed.previewHash).not.toBe(pa.previewHash);
  expect(await preview(otherCookie, f.body)).toEqual(pb);
  expect(await preview(thirdCookie, f.body)).toEqual(pc);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
});
