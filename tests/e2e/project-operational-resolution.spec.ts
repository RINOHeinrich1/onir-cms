import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectDecisionDraft } from "../../src/domain/project-bundle/decision-draft";
import type { ProjectOperationalResolution } from "../../src/domain/project-bundle/operational-resolution";
import { functionalChoices } from "../helpers/project-functional";
import { archiveOf, png } from "../helpers/project-operational-resolution";
import { makeB3DbFixture } from "../helpers/project-operational-resolution-db";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C3B3 !== "1", "E2E_UI05C3B3=1 requis");
const endpoint = "/api/project-bundles/plan/operational";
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
    db.pathname !== "/onir_ui05c3b3_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C3B3_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C3-B3 requis");
  if (
    process.env.STORAGE_DRIVER !== "disk" ||
    !/^\/tmp\/onir-ui05c3b3-[A-Za-z0-9_-]+$/.test(process.env.MEDIA_DIR ?? "") ||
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
    operational: ProjectOperationalResolution;
  };
  expect(data.ok).toBe(true);
  expect(data.operational.readyToProvision).toBe(false);
  expect(Object.keys(data).sort()).toEqual([
    "draft",
    "functional",
    "ok",
    "operational",
    "preview",
    "structure",
  ]);
  expect(data.operational).not.toHaveProperty("planHash");
  return data;
}
test("C3-B3 HTTP JSON/archive, physical template, grants, slots, isolation and zero writes", async () => {
  const dir = process.env.MEDIA_DIR;
  if (!dir) throw Error("MEDIA_DIR required");
  const f = await makeB3DbFixture(pool, a, b, c, dir);
  const request = { bundle: f.bundle, choices: [] };
  expect((await call(endpoint, undefined, "POST", request)).status).toBe(401);
  expect((await call(endpoint, readerCookie, "POST", request)).status).toBe(403);
  for (const key of ["organizationId", "secretValues", "operationalHash", "targetId", "planHash"])
    expect((await call(endpoint, adminCookie, "POST", { ...request, [key]: b })).status).toBe(400);
  const initial = await inspect(await call(endpoint, adminCookie, "POST", request));
  const meta = { choices: functionalChoices(initial.draft), basisHash: initial.draft.basisHash };
  const counts = await f.counts(),
    facts = await f.facts();
  const archive = archiveOf(f.bundle);
  const good = await inspect(await binary(adminCookie, archive, meta));
  expect(good.operational.status).toBe("candidates_checked");
  expect(good.operational.items.find((i) => i.subject.kind === "secret")?.state).toBe(
    "value_required_at_commit",
  );
  expect(good.operational.items.find((i) => i.subject.kind === "asset")?.code).toBe(
    "asset_bytes_and_consumer_verified",
  );
  expect(good.operational.items.find((i) => i.subject.kind === "template")?.code).toBe(
    "template_local_package_verified",
  );
  const json = await inspect(
    await call(endpoint, adminCookie, "POST", { ...meta, bundle: f.bundle }),
  );
  expect(json.operational.status).toBe("resolution_required");
  expect((await binary(otherCookie, archive, meta)).status).toBe(409);
  expect((await binary(marketerCookie, archive, meta)).status).toBe(409);
  expect((await binary(adminCookie, archive, { ...meta, secretValues: ["bad"] })).status).toBe(400);
  const bad = Buffer.from(png);
  bad.writeUInt8(bad.readUInt8(bad.length - 1) ^ 1, bad.length - 1);
  expect(
    (await binary(adminCookie, archiveOf(f.bundle, [["assets/logo.png", bad]]), meta)).status,
  ).toBe(400);
  await f.corrupt();
  const broken = await inspect(await binary(adminCookie, archive, meta));
  expect(broken.operational.status).toBe("resolution_required");
  expect(broken.operational.operationalHash).not.toBe(good.operational.operationalHash);
  await f.restore();
  expect(await inspect(await binary(adminCookie, archive, meta))).toEqual(good);
  expect(
    (await inspect(await call(endpoint, thirdCookie, "POST", request))).operational.status,
  ).toBe("blocked");
  for (const v of f.privateValues) expect(JSON.stringify(good)).not.toContain(v);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.setPrivate();
  const other = await inspect(await call(endpoint, otherCookie, "POST", request));
  for (const v of f.privateValues) expect(JSON.stringify(other)).not.toContain(v);
  expect(other.operational.status).not.toBe("candidates_checked");
});
