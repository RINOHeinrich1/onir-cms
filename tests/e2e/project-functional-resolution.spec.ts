import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import type { ProjectDecisionDraft } from "../../src/domain/project-bundle/decision-draft";
import type { ProjectFunctionalResolution } from "../../src/domain/project-bundle/functional-resolution";
import type { ProjectStructuralResolution } from "../../src/domain/project-bundle/structural-resolution";
import { makeFunctionalDbFixture } from "../helpers/project-functional-db";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C3B2 !== "1", "E2E_UI05C3B2=1 requis");
const resolve = "/api/project-bundles/resolve";
const plan = "/api/project-bundles/plan";
const structure = "/api/project-bundles/plan/structure";
const functional = "/api/project-bundles/plan/functional";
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
    db.pathname !== "/onir_ui05c3b2_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C3B2_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C3-B2 requis");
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

async function observe(cookie: string, body: unknown) {
  const response = await call(functional, cookie, "POST", body);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const r = (await response.json()) as {
    ok: true;
    preview: ProjectResolutionPreview;
    draft: ProjectDecisionDraft;
    structure: ProjectStructuralResolution;
    functional: ProjectFunctionalResolution;
  };
  expect(r.ok).toBe(true);
  expect(r.structure.readyToProvision).toBe(false);
  expect(r.functional.readyToProvision).toBe(false);
  expect(Object.keys(r).sort()).toEqual(["draft", "functional", "ok", "preview", "structure"]);
  expect(r.functional).not.toHaveProperty("planHash");
  expect(r.draft.readyToProvision).toBe(false);
  expect(r).not.toHaveProperty("spec");
  expect(r).not.toHaveProperty("structuralTargets");
  expect(r.structure).not.toHaveProperty("planHash");
  expect(r.structure).not.toHaveProperty("proof");
  expect(r.structure).not.toHaveProperty("expiresAt");
  return r;
}
test("C3-B2 HTTP réel : graphe fonctionnel, isolation, défauts, stale, zéro création", async () => {
  const f = await makeFunctionalDbFixture(pool, a, b, c);
  const request = { bundle: f.bundle, choices: [] };
  expect((await call(functional, undefined, "POST", request)).status).toBe(401);
  expect((await call(functional, readerCookie, "POST", request)).status).toBe(403);
  for (const field of [
    "organizationId",
    "targetId",
    "functional",
    "functionalHash",
    "structuralHash",
    "planHash",
  ])
    expect((await call(functional, adminCookie, "POST", { ...request, [field]: b })).status).toBe(
      400,
    );
  const counts = await f.counters(),
    facts = await f.facts();
  const select = async (cookie: string, bundle = f.bundle) => {
    const before = await observe(cookie, { bundle, choices: [] });
    const body = {
      bundle,
      basisHash: before.draft.basisHash,
      choices: before.draft.decisions.flatMap((d) =>
        d.state === "choice_required"
          ? d.allowedActions.map((action) => ({ key: d.key, action }))
          : [],
      ),
    };
    return { body, result: await observe(cookie, body) };
  };
  const free = await select(adminCookie);
  expect(free.result.structure.status).toBe("targets_identified");
  expect(free.result.functional.status).toBe("candidates_checked");
  expect(free.result.functional.items.every((i) => i.state === "candidate_checked")).toBe(true);
  expect(free.result.functional.items.filter((i) => i.subject.kind === "binding")).toHaveLength(2);
  expect(
    await observe(adminCookie, { ...free.body, choices: [...free.body.choices].reverse() }),
  ).toEqual(free.result);
  for (const [path, expected, body] of [
    [
      structure,
      {
        ok: true,
        preview: free.result.preview,
        draft: free.result.draft,
        structure: free.result.structure,
      },
      free.body,
    ],
    [plan, { ok: true, preview: free.result.preview, draft: free.result.draft }, free.body],
    [resolve, { ok: true, preview: free.result.preview }, f.bundle],
  ] as const) {
    const res = await call(path, adminCookie, "POST", body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(expected);
  }
  const other = await select(otherCookie),
    absent = await select(thirdCookie);
  expect(other.result.functional.status).toBe("resolution_required");
  expect(absent.result.functional.status).toBe("candidates_checked");
  expect(absent.result.structure.items.some((i) => i.state === "installation_candidate")).toBe(
    true,
  );
  for (const cookie of [otherCookie, thirdCookie, marketerCookie]) {
    const res = await call(functional, cookie, "POST", free.body);
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toContain("no-store");
  }
  for (const result of [free.result, other.result, absent.result])
    for (const v of f.privateValues) expect(JSON.stringify(result)).not.toContain(v);
  expect(await f.counters()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.changeDefault();
  const changed = await f.facts();
  expect((await call(functional, adminCookie, "POST", free.body)).status).toBe(409);
  expect((await select(adminCookie)).result.functional.functionalHash).not.toBe(
    free.result.functional.functionalHash,
  );
  expect(await select(otherCookie)).toEqual(other);
  expect(await select(thirdCookie)).toEqual(absent);
  expect(await f.counters()).toEqual(counts);
  expect(await f.facts()).toEqual(changed);
  expect(
    (
      await pool.query(
        "SELECT tokens_used::int FROM organization_ai_budgets WHERE organization_id=$1",
        [a],
      )
    ).rows[0],
  ).toEqual({ tokens_used: 73 });
});
