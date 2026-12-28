import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import type { ProjectDecisionDraft } from "../../src/domain/project-bundle/decision-draft";
import { makeOperationalDbFixture } from "../helpers/project-operational-db";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C3A !== "1", "E2E_UI05C3A=1 requis");
const resolve = "/api/project-bundles/resolve";
const plan = "/api/project-bundles/plan";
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
    db.pathname !== "/onir_ui05c3a_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C3A_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C3-A requis");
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

async function previewPlan(cookie: string, body: unknown) {
  const response = await call(plan, cookie, "POST", body);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const result = (await response.json()) as {
    ok: true;
    preview: ProjectResolutionPreview;
    draft: ProjectDecisionDraft;
  };
  expect(result.ok).toBe(true);
  expect(result.draft.readyToProvision).toBe(false);
  expect(result.preview.readyToProvision).toBe(false);
  expect(result.draft).not.toHaveProperty("planHash");
  expect(result.draft).not.toHaveProperty("proof");
  expect(result).not.toHaveProperty("spec");
  return result;
}
test("Plan d'intention réel : refus, staleness, isolation A/B/C et aucune création", async () => {
  const f = await makeOperationalDbFixture(pool, a, b, c);
  const request = { bundle: f.body, choices: [] };
  expect((await call(plan, undefined, "POST", request)).status).toBe(401);
  expect((await call(plan, readerCookie, "POST", request)).status).toBe(403);
  expect((await call(plan, adminCookie, "POST", { ...request, organizationId: b })).status).toBe(
    400,
  );
  expect(
    (await call(plan, adminCookie, "POST", { ...request, preview: { readyToProvision: true } }))
      .status,
  ).toBe(400);
  const counts = await f.counts(),
    facts = await f.facts();
  const graph = async () =>
    (
      await pool.query(`SELECT
    (SELECT count(*) FROM business_views) AS views,
    (SELECT count(*) FROM business_view_attachments) AS attachments,
    (SELECT count(*) FROM template_business_view_bindings) AS bv,
    (SELECT count(*) FROM template_fiche_data_bindings) AS fiche`)
    ).rows[0];
  const beforeGraph = await graph();
  const pa = await previewPlan(adminCookie, request),
    pb = await previewPlan(otherCookie, request),
    pc = await previewPlan(thirdCookie, request);
  expect(pa.draft.status).toBe("blocked");
  expect(pb.draft.status).toBe("blocked");
  expect(pc.draft.status).toBe("blocked");
  await f.grant();
  const current = await previewPlan(adminCookie, request);
  expect(current.draft.status).toBe("choices_required");
  const old = await call(resolve, adminCookie, "POST", f.body);
  expect(old.status).toBe(200);
  expect(await old.json()).toEqual({ ok: true, preview: current.preview });
  const choices = current.draft.decisions.flatMap((d) =>
    d.state === "choice_required" ? d.allowedActions.map((action) => ({ key: d.key, action })) : [],
  );
  const body = { bundle: f.body, basisHash: current.draft.basisHash, choices };
  const stale = await call(plan, adminCookie, "POST", { ...body, basisHash: pa.draft.basisHash });
  expect(stale.status).toBe(409);
  expect(stale.headers.get("cache-control")).toContain("no-store");
  expect(await stale.json()).toMatchObject({
    ok: false,
    issues: [{ code: "decision_basis_changed" }],
  });
  expect((await call(plan, otherCookie, "POST", body)).status).toBe(409);
  expect((await call(plan, thirdCookie, "POST", body)).status).toBe(409);
  expect((await call(plan, marketerCookie, "POST", body)).status).toBe(409);
  const market = await previewPlan(marketerCookie, request);
  expect(market.draft.status).toBe("blocked");
  const illegal = {
    key: current.draft.decisions.find((d) => d.subject.kind === "project")?.key,
    action: "create_project_inactive",
  };
  expect((await call(plan, adminCookie, "POST", { ...body, choices: [illegal] })).status).toBe(400);
  const selected = await previewPlan(adminCookie, body);
  expect(selected.draft.status).toBe("resolution_required");
  expect(selected.draft.decisions.filter((d) => d.state === "selected")).toHaveLength(
    choices.length,
  );
  expect(await previewPlan(adminCookie, { ...body, choices: [...choices].reverse() })).toEqual(
    selected,
  );
  expect(await previewPlan(otherCookie, request)).toEqual(pb);
  expect(await previewPlan(thirdCookie, request)).toEqual(pc);
  for (const r of [pa, pb, pc, current, market, selected])
    for (const value of f.privateValues) expect(JSON.stringify(r)).not.toContain(value);
  await f.disable();
  expect((await call(plan, adminCookie, "POST", body)).status).toBe(409);
  expect((await previewPlan(adminCookie, request)).draft.status).toBe("blocked");
  expect(await f.counts()).toEqual(counts);
  expect(await graph()).toEqual(beforeGraph);
  expect(await f.facts()).toEqual(facts);
});
