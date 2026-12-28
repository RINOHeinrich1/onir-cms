import { randomBytes, scryptSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { validateFicheCollecte } from "../../src/domain/entities/fiche-collecte";
import type { ProjectResolutionPreview } from "../../src/domain/project-bundle/contracts";
import { pgConfidentialiteRepository } from "../../src/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "../../src/infrastructure/db/fiche-collecte-repository";
import { projectAccessFixture } from "../helpers/project-access";
import { e2eBaseUrl, e2eDatabaseUrl, loginAs } from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_UI05C2A !== "1", "E2E_UI05C2A=1 requis");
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
    db.pathname !== "/onir_ui05c2a_test" ||
    !process.env.E2E_BASE_URL ||
    process.env.ONIR_UI05C2A_ALLOW_RESET !== "1"
  )
    throw new Error("Environnement local jetable UI05-C2-A requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  a = await org(`Accès A ${suffix}`);
  b = await org(`Accès B ${suffix}`);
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
async function counts() {
  const { rows } = await pool.query(`SELECT
    (SELECT count(*) FROM visual_templates) AS templates,
    (SELECT count(*) FROM visual_template_versions) AS versions,
    (SELECT count(*) FROM visual_template_assets) AS assets,
    (SELECT count(*) FROM organization_visual_templates) AS assignments,
    (SELECT count(*) FROM fiche_collectes) AS models,
    (SELECT count(*) FROM confidentialites) AS privacy,
    (SELECT count(*) FROM app_users) AS accounts,
    (SELECT count(*) FROM fiche_collecte_versions) AS model_versions,
    (SELECT count(*) FROM chat_links) AS projects,
    (SELECT count(*) FROM chatbot_configs) AS configs,
    (SELECT count(*) FROM ai_usage_events) AS events,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_budgets) AS budget,
    (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_allocations) AS allocations`);
  return rows[0];
}
test("Accès natifs réels : profil exclusif, confidentialité tenant et aucun changement de quota", async () => {
  const definition = rich.spec.dependencies.models[2];
  if (!definition) throw Error("profile fixture");
  const parsed = validateFicheCollecte({
    ...definition.definition,
    key: `profil-${suffix}`,
    ownershipPolicy: "shared",
  });
  if (!parsed.ok) throw Error("profile invalid");
  const models = pgFicheCollecteRepository(pool, { bypassCache: true });
  const first = await models.create(a, parsed.value, null);
  await models.create(b, parsed.value, null);
  const policy = {
    titre: `Politique-${suffix}`,
    texte: "Consentement de test",
    lien: "",
    actif: true,
  };
  const privacy = pgConfidentialiteRepository(pool);
  const current = await privacy.create(a, { ...policy, createdBy: null });
  await privacy.create(b, { ...policy, texte: "MARQUEUR_PRIVE_TENANT_B", createdBy: null });
  const body = projectAccessFixture(first, policy);
  expect((await call(resolve, undefined, "POST", body)).status).toBe(401);
  expect((await call(resolve, readerCookie, "POST", body)).status).toBe(403);
  expect((await call(resolve, adminCookie, "POST", { ...body, organizationId: b })).status).toBe(
    400,
  );
  const initial = await counts();
  const free = await preview(adminCookie, body);
  expect(free.access.registration).toEqual({
    kind: "explicit",
    approvalRequired: true,
    twoFactorRequired: true,
    profileModelRef: "profil",
  });
  expect(free.access.profile.state).toBe("reuse_review");
  expect(free.access.privacy[0]?.state).toBe("reuse_review");
  const other = await preview(otherCookie, body);
  expect(other.access.profile.state).toBe("reuse_review");
  expect(other.access.privacy[0]?.state).toBe("collision");
  expect(JSON.stringify(other)).not.toContain("MARQUEUR_PRIVE_TENANT_B");
  expect(await counts()).toEqual(initial);
  const {
    rows: [link],
  } = await pool.query<{ id: string }>(
    `INSERT INTO chat_links
    (organization_id,token_hash,type,label,actif,profile_model_id,registration_requires_approval,registration_two_factor_required,
    max_tokens,token_reset_mode,token_reset_days,tokens_used,token_period_started_at)
    VALUES ($1,$2,'standard','C2A',false,$3,true,true,100,'duration',1,73,now()-interval '3 days') RETURNING id`,
    [a, `c2a-${suffix}`, first.id],
  );
  if (!link) throw Error("link fixture");
  const quota = async () =>
    (
      await pool.query(
        "SELECT tokens_used::int,token_period_started_at,profile_model_id,registration_requires_approval,registration_two_factor_required FROM chat_links WHERE id=$1",
        [link.id],
      )
    ).rows[0];
  const before = await counts(),
    beforeQuota = await quota();
  expect(beforeQuota).toMatchObject({
    tokens_used: 73,
    profile_model_id: first.id,
    registration_requires_approval: true,
    registration_two_factor_required: true,
  });
  const occupied = await preview(adminCookie, body);
  expect(occupied.access.profile.state).toBe("occupied");
  expect(occupied.previewHash).not.toBe(free.previewHash);
  expect(JSON.stringify(occupied)).not.toContain(first.id);
  expect(JSON.stringify(occupied)).not.toContain(link.id);
  expect(await preview(otherCookie, body)).toEqual(other);
  const dormant = structuredClone(body);
  dormant.spec.project.channels.page.enabled = false;
  expect((await preview(adminCookie, dormant)).access.registration).toEqual(
    free.access.registration,
  );
  const broken = structuredClone(body);
  Object.assign(broken.spec.project.channels.page, { identificationMode: "internal" });
  broken.spec.project.channels.widget.enabled = true;
  const invalid = await preview(adminCookie, broken);
  expect(invalid.status).toBe("blocked");
  expect(invalid.diagnostics).toContainEqual({
    code: "channel_combination_incompatible",
    path: "/spec/project/channels",
    kind: "blocking",
  });
  const noProfile = structuredClone(body);
  Object.assign(noProfile.spec.project.registration, { profileModelRef: null });
  expect((await call(resolve, adminCookie, "POST", noProfile)).status).toBe(400);
  await pool.query("UPDATE confidentialites SET actif=false,updated_at=now() WHERE id=$1", [
    current.id,
  ]);
  const changed = await preview(adminCookie, body);
  expect(changed.access.privacy[0]?.state).toBe("collision");
  expect(changed.previewHash).not.toBe(occupied.previewHash);
  expect(await counts()).toEqual(before);
  expect(await quota()).toEqual(beforeQuota);
});
