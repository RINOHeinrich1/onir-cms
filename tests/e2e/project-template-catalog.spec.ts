import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectTemplateCatalogEntry } from "../../src/domain/project-template-catalog";
import { catalogArchive, recommendation } from "../helpers/project-template-catalog";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05B2 !== "1", "E2E_UI05B2=1 requis");
const registry = "/api/visual-templates/catalog-descriptors";
const catalog = "/api/organization/visual-templates/recommendations";
const criteria = {
  surface: "page",
  identificationMode: "registered",
  requiredCapabilities: ["data"],
  requiredParams: [{ key: "title", type: "string" }],
  requiredContracts: [{ key: "sales", version: 1, provider: "business_view" }],
};
const suffix = randomBytes(5).toString("hex");
let pool: Pool;
let a: string, b: string;
type Role = "admin" | "marketeur" | "lecteur";
let superCookie: string,
  adminCookie: string,
  readerCookie: string,
  marketerCookie: string,
  otherCookie: string;
const users: string[] = [];
async function org(name: string) {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO organizations(name) VALUES ($1) RETURNING id",
    [name],
  );
  if (!rows[0]) throw new Error("org");
  return rows[0].id;
}
async function member(role: Role, organizationId: string, superadmin = false) {
  const password = `${randomBytes(24).toString("hex")}A!1`;
  const salt = randomBytes(16);
  const hash = `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`;
  const email = `catalog-${role}-${randomBytes(8).toString("hex")}@example.test`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email,password_hash,role,must_change_password,actif,is_super_admin,last_active_organization_id)
    VALUES ($1,$2,$3,false,true,$4,$5) RETURNING id`,
    [email, hash, role, superadmin, organizationId],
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
async function getEntries(cookie: string, withCriteria = true) {
  const response = await call(
    catalog,
    cookie,
    withCriteria ? "POST" : "GET",
    withCriteria ? criteria : undefined,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return ((await response.json()) as { entries: ProjectTemplateCatalogEntry[] }).entries;
}
async function upload(
  path: string,
  cookie: string,
  key: string,
  extra: Record<string, unknown> = {},
) {
  const form = new FormData();
  form.set(
    "fichier",
    new File([new Uint8Array(catalogArchive(key, extra))], `${key}.onirtech-template`, {
      type: "application/zip",
    }),
  );
  const result = await call(path, cookie, "POST", form);
  expect(result.status).toBe(201);
  return (await result.json()) as { template: { id: string }; version: { id: string } };
}
test.beforeAll(async () => {
  const db = new URL(e2eDatabaseUrl()),
    web = new URL(e2eBaseUrl());
  const local = (u: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (
    !local(db) ||
    !local(web) ||
    db.pathname !== "/onir_ui05b2_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05B2_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-B2 requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  a = await org(`Catalogue A ${suffix}`);
  b = await org(`Catalogue B ${suffix}`);
  superCookie = await member("admin", a, true);
  adminCookie = await member("admin", a);
  readerCookie = await member("lecteur", a);
  marketerCookie = await member("marketeur", a);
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
test("Catalogue réel : publication, package importé, droits, tenant, retrait", async () => {
  const key = `catalog-${suffix}`,
    privateKey = `private-${suffix}`,
    withdrawn = `withdrawn-${suffix}`;
  const descriptor = {
    publisherId: "onirtech",
    key,
    version: "1.0.0",
    name: "Descripteur seul",
    description: "",
    active: true,
    expectedRevision: 0,
    recommendation: { scope: "generalist" },
  };
  const counts = async () =>
    (
      await pool.query(`SELECT (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM visual_template_versions) AS versions,
    (SELECT count(*) FROM organization_visual_templates) AS assignments`)
    ).rows[0];
  const before = await counts();
  expect((await call(catalog)).status).toBe(401);
  for (const cookie of [adminCookie, readerCookie, marketerCookie]) {
    expect((await call(registry, cookie, "POST", descriptor)).status).toBe(403);
  }
  expect((await call(registry, superCookie, "POST", descriptor)).status).toBe(201);
  expect((await call(registry, superCookie, "POST", descriptor)).status).toBe(409);
  expect(await counts()).toEqual(before);
  for (const cookie of [adminCookie, readerCookie, otherCookie]) {
    expect((await getEntries(cookie)).find((e) => e.key === key)).toMatchObject({
      knowledge: "descriptive_only",
      availability: "known_without_package",
      selectable: false,
      installationAllowed: false,
      technical: null,
    });
  }
  expect(
    (await call(catalog, adminCookie, "POST", { ...criteria, organizationId: b })).status,
  ).toBe(400);
  const legacy = await upload(
    "/api/organization/visual-templates/import",
    adminCookie,
    `legacy-${suffix}`,
  );
  expect(
    (await getEntries(adminCookie)).find((e) => e.versionId === legacy.version.id),
  ).toMatchObject({
    knowledge: "verified_manifest",
    availability: "installed",
    recommendation: null,
  });
  const privatePackage = await upload(
    "/api/organization/visual-templates/import",
    adminCookie,
    privateKey,
    { recommendation },
  );
  expect((await getEntries(adminCookie)).find((e) => e.key === privateKey)).toMatchObject({
    origin: "organization",
    availability: "installed",
    templateId: privatePackage.template.id,
  });
  expect((await getEntries(otherCookie)).some((e) => e.key === privateKey)).toBe(false);
  const imported = await upload("/api/visual-templates/import", superCookie, key, {
    recommendation,
  });
  const actual = (await getEntries(adminCookie)).filter((e) => e.key === key);
  expect(actual).toHaveLength(1);
  expect(actual[0]).toMatchObject({
    availability: "installed",
    knowledge: "verified_manifest",
    recommendation,
    versionId: imported.version.id,
    compatibility: "unknown",
    selectable: false,
  });
  // Condition de fixture pour tester la projection de la santé stockée :
  // ce n'est pas une attestation de santé runtime.
  await pool.query("UPDATE visual_template_versions SET health_status='ok' WHERE id=$1", [
    imported.version.id,
  ]);
  expect((await getEntries(adminCookie)).find((e) => e.key === key)).toMatchObject({
    compatibility: "compatible",
    selectable: true,
  });
  expect((await getEntries(adminCookie, false)).find((e) => e.key === key)).toMatchObject({
    compatibility: "unknown",
    selectable: false,
  });
  expect((await getEntries(readerCookie)).find((e) => e.key === key)).toMatchObject({
    compatibility: "compatible",
    selectable: false,
  });
  const install = `/api/organization/visual-templates/${imported.template.id}`;
  expect((await call(install, adminCookie, "DELETE")).status).toBe(200);
  expect((await getEntries(adminCookie)).find((e) => e.key === key)).toMatchObject({
    availability: "available",
    installationAllowed: true,
    selectable: false,
  });
  expect((await getEntries(marketerCookie)).find((e) => e.key === key)).toMatchObject({
    availability: "available",
    installationAllowed: false,
  });
  expect((await call(install, marketerCookie, "PUT")).status).toBe(403);
  expect((await getEntries(otherCookie)).find((e) => e.key === key)).toMatchObject({
    availability: "installed",
  });
  expect((await call(install, adminCookie, "PUT")).status).toBe(200);
  await pool.query("UPDATE visual_template_versions SET disabled_at=now() WHERE id=$1", [
    imported.version.id,
  ]);
  expect((await getEntries(adminCookie)).filter((e) => e.key === key)).toEqual([
    expect.objectContaining({
      availability: "installed",
      compatibility: "incompatible",
      selectable: false,
    }),
  ]);
  expect(
    (await call(registry, superCookie, "POST", { ...descriptor, key: withdrawn })).status,
  ).toBe(201);
  expect(
    (
      await call(registry, superCookie, "POST", {
        ...descriptor,
        key: withdrawn,
        expectedRevision: 1,
        active: false,
      })
    ).status,
  ).toBe(201);
  expect((await getEntries(adminCookie)).some((e) => e.key === withdrawn)).toBe(false);
});
