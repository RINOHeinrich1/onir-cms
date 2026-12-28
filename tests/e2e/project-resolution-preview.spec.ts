import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import { resolutionFixture } from "../helpers/project-resolution";
import { catalogArchive } from "../helpers/project-template-catalog";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C1 !== "1", "E2E_UI05C1=1 requis");
const registry = "/api/visual-templates/catalog-descriptors";
const resolve = "/api/project-bundles/resolve";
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
    db.pathname !== "/onir_ui05c1_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C1_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C1 requis");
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
async function counts() {
  const { rows } = await pool.query(`SELECT
    (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM visual_template_versions) AS versions,
    (SELECT count(*) FROM visual_template_assets) AS assets,
    (SELECT count(*) FROM organization_visual_templates) AS assignments,
    (SELECT count(*) FROM fiche_collectes) AS models,
    (SELECT count(*) FROM fiche_collecte_versions) AS model_versions,
    (SELECT count(*) FROM chat_links) AS projects,
    (SELECT count(*) FROM chatbot_configs) AS configs,
    (SELECT count(*) FROM ai_usage_events) AS events,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_budgets) AS budget,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_allocations) AS allocations`);
  return rows[0];
}
test("Résolution JSON réelle : exactitude, droits, isolation et zéro création/débit", async () => {
  test.skip(
    process.env.E2E_UI05C1_BAD_PLATFORM === "1",
    "Recette normale sur nœud correctement configuré",
  );
  const key = `resolution-${suffix}`;
  const body = resolutionFixture(key);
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
  expect((await call(resolve, undefined, "POST", body)).status).toBe(401);
  expect((await call(resolve, readerCookie, "POST", body)).status).toBe(403);
  expect((await call(resolve, adminCookie, "POST", { ...body, organizationId: b })).status).toBe(
    400,
  );
  expect((await call(registry, superCookie, "POST", descriptor)).status).toBe(201);
  let before = await counts();
  const known = await preview(adminCookie, body);
  expect(known.templates[0]).toMatchObject({
    availability: "known_without_package",
    installationAllowed: false,
  });
  expect(await counts()).toEqual(before);
  const imported = await upload("/api/visual-templates/import", superCookie, key);
  // Only a fixture for the stored health signal; not a live template-health test.
  await pool.query("UPDATE visual_template_versions SET health_status='ok' WHERE id=$1", [
    imported.version.id,
  ]);
  before = await counts();
  const first = await preview(adminCookie, body);
  expect(first.templates[0]).toMatchObject({
    availability: "installed",
    compatibility: "compatible",
  });
  expect(await preview(adminCookie, body)).toEqual(first);
  expect((await preview(otherCookie, body)).templates[0]?.availability).toBe("installed");
  expect(first.previewHash).not.toBe(known.previewHash);
  expect(await counts()).toEqual(before);
  const install = `/api/organization/visual-templates/${imported.template.id}`;
  expect((await call(install, adminCookie, "DELETE")).status).toBe(200);
  const secondVersion = await upload("/api/visual-templates/import", superCookie, key, {
    version: "1.0.1",
  });
  await pool.query("UPDATE visual_template_versions SET health_status='ok' WHERE id=$1", [
    secondVersion.version.id,
  ]);
  const privateKey = `private-${suffix}`;
  const privatePackage = await upload(
    "/api/organization/visual-templates/import",
    adminCookie,
    privateKey,
  );
  await pool.query("UPDATE visual_template_versions SET health_status='ok' WHERE id=$1", [
    privatePackage.version.id,
  ]);
  before = await counts();
  const available = await preview(adminCookie, body);
  expect(available.templates[0]).toMatchObject({
    availability: "available",
    installationAllowed: true,
    effectiveVersion: "1.0.0",
  });
  expect(available.previewHash).not.toBe(first.previewHash);
  expect((await preview(marketerCookie, body)).templates[0]).toMatchObject({
    availability: "available",
    installationAllowed: false,
  });
  expect((await preview(otherCookie, body)).templates[0]?.availability).toBe("installed");
  const privateBundle = resolutionFixture(privateKey);
  expect((await preview(adminCookie, privateBundle)).templates[0]).toMatchObject({
    availability: "installed",
    origin: "organization",
  });
  const forbidden = await preview(otherCookie, privateBundle);
  expect(forbidden.templates[0]).toMatchObject({
    availability: "unresolved",
    knowledge: "unresolved",
    manifestSha256: null,
  });
  expect(JSON.stringify(forbidden)).not.toContain(privatePackage.template.id);
  expect(await counts()).toEqual(before);
  await pool.query("UPDATE visual_template_versions SET disabled_at=now() WHERE id=$1", [
    imported.version.id,
  ]);
  const disabled = await preview(adminCookie, body);
  expect(disabled.status).toBe("blocked");
  expect(disabled.templates[0]?.compatibility).toBe("incompatible");
  expect(await counts()).toEqual(before);
});

test("Import plateforme : connexion RLS mal configurée refusée et compensée", async () => {
  test.skip(
    process.env.E2E_UI05C1_BAD_PLATFORM !== "1",
    "Nœud séparé avec PLATFORM_DATABASE_URL=DATABASE_URL requis",
  );
  const before = await counts();
  const key = `filtered-${suffix}`;
  const data = new FormData();
  data.set(
    "fichier",
    new File([new Uint8Array(catalogArchive(key))], `${key}.onirtech-template`, {
      type: "application/zip",
    }),
  );
  const res = await call("/api/visual-templates/import", superCookie, "POST", data);
  expect(res.status).toBe(500);
  expect(await counts()).toEqual(before);
  expect(
    (await pool.query("SELECT count(*)::int AS n FROM visual_templates WHERE key=$1", [key]))
      .rows[0],
  ).toEqual({ n: 0 });
});
