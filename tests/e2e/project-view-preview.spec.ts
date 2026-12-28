import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import { makeViewDbFixture } from "../helpers/project-view-db";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C2C !== "1", "E2E_UI05C2C=1 requis");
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
    db.pathname !== "/onir_ui05c2c_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C2C_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C2-C requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  a = await org(`View A ${suffix}`);
  b = await org(`View B ${suffix}`);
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

test("Vues et bindings : compilation déclarative, défauts natifs isolés, aucun résultat métier", async () => {
  const f = await makeViewDbFixture(pool, a, b);
  expect((await call(resolve, undefined, "POST", f.body)).status).toBe(401);
  expect((await call(resolve, readerCookie, "POST", f.body)).status).toBe(403);
  expect((await call(resolve, adminCookie, "POST", { ...f.body, organizationId: b })).status).toBe(
    400,
  );
  const counts = await f.counts(),
    facts = await f.facts();
  const pa = await preview(adminCookie, f.body),
    pb = await preview(otherCookie, f.body),
    external = await preview(adminCookie, f.external);
  expect(pa.viewGraph.views[0]).toMatchObject({
    state: "compiled_review",
    columns: [
      { key: "nom", type: "string" },
      { key: "total", type: "number" },
    ],
  });
  expect(pa.viewGraph.attachments[0]?.state).toBe("review");
  expect(pa.viewGraph.bindings.map((x) => [x.contractKey, x.state])).toEqual([
    ["sales", "unbound_review"],
    ["products", "mask_default_review"],
  ]);
  expect(pb.viewGraph.bindings.map((x) => [x.contractKey, x.state])).toEqual([
    ["sales", "blocked"],
    ["products", "unbound_review"],
  ]);
  expect(external.viewGraph.attachments[0]).toEqual({
    ref: f.externalRef,
    kind: "external",
    state: "mapping_required",
  });
  expect(external.viewGraph.bindings[0]?.state).toBe("mapping_required");
  for (const p of [pa, pb]) {
    expect(JSON.stringify(p)).not.toContain("PRIVATE_B_VIEW_C2C");
    for (const id of f.privateIds) expect(JSON.stringify(p)).not.toContain(id);
  }
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.changeDefault();
  const changed = await f.facts();
  expect((await preview(adminCookie, f.body)).previewHash).not.toBe(pa.previewHash);
  expect(await preview(otherCookie, f.body)).toEqual(pb);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(changed);
});
