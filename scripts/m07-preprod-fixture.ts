/**
 * M07 fixture builder (historical preprod or explicitly isolated local). No restore/reset, no password or
 * provider-secret copying. Only new run-labelled organizations and entities.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { Pool } from "pg";
import { withFicheAccess } from "../src/application/fiche-access-context";
import { loadBusinessViewCatalog } from "../src/application/use-cases/business-views/catalog-loader";
import {
  type BusinessViewParameterDefinition,
  planParameterContractPublication,
} from "../src/domain/business-views/parameter-contract";
import { hashLinkToken } from "../src/domain/link-token";
import { hashAppUserPassword } from "../src/infrastructure/auth/app-user-password";
import { pgBusinessViewRepository } from "../src/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "../src/infrastructure/db/business-views/compile-business-view";
import { pgFicheRepository } from "../src/infrastructure/db/fiche-repository";
import { mediaStorage } from "../src/infrastructure/storage";
import { hashSessionToken } from "../src/lib/session-token";
import { fixtureFicheDefinition } from "./lib/fixture-fiche-definition";
import {
  localDatabaseName,
  localOrigins,
  localQualification,
  localTarget,
} from "./lib/m07-local-target";

const BASE = localQualification ? localOrigins[0] : "https://preprod-cms.onirtech.com";
const file = process.env.M07_FIXTURE_FILE ?? "/tmp/onir-m07-fixture.json";
const command = process.argv[2] ?? "seed";
const local = localQualification ? localTarget() : null;
let dbUrl: URL;
let auth: string | undefined;
if (local) {
  assert(
    ["seed", "providers", "preflight"].includes(command),
    "Local cleanup is external: never run preprod cleanup",
  );
  dbUrl = local.owner;
} else {
  assert(
    process.env.M07_PREPROD_CONFIRM === "onir-preprod-5436-only",
    "Explicit preprod permission required",
  );
  assert(
    file.startsWith("/tmp/onir-m07-") && file.endsWith(".json"),
    "Use a private /tmp/onir-m07-*.json manifest",
  );
  dbUrl = new URL(process.env.M07_PREPROD_DATABASE_URL ?? "postgres://invalid");
  assert(
    ["127.0.0.1", "localhost"].includes(dbUrl.hostname) &&
      dbUrl.port === "5436" &&
      dbUrl.pathname === "/onir_cms",
    "Refusing non-preprod database endpoint",
  );
  assert(process.env.M07_BASE_URL === BASE, "Refusing non-preprod HTTP origin");
  const basicUser = process.env.M07_BASIC_USER;
  const basicPassword = process.env.M07_BASIC_PASSWORD;
  assert(basicUser && basicPassword, "Provide authorized Basic Auth only through environment");
  auth = "Basic " + Buffer.from(basicUser + ":" + basicPassword).toString("base64");
}
process.env.RUNTIME_CACHE_ENABLED = "false"; // fixture process only; never changes server flags
delete process.env.RUNTIME_CACHE_URL;
delete process.env.VALKEY_URL;
process.env.ONIR_FICHE_OWNERSHIP = "true"; // fixture process only; actual server flag must be proved separately
const db = new Pool({ connectionString: dbUrl.toString(), max: 4 });
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=",
  "base64",
);
const run = randomBytes(5).toString("hex");
const prefix = "RECETTE-M07-" + run;
const state: any = {
  base: BASE,
  run,
  prefix,
  status: "partial",
  groups: {},
  users: [],
  orgs: [],
  storageKeys: [],
  errors: {},
};
const persist = () => {
  writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 });
  chmodSync(file, 0o600);
};
async function one(sql: string, values: unknown[]) {
  const r = await db.query(sql, values);
  assert.equal(r.rows.length, 1, "Fixture query expected one row");
  return r.rows[0];
}
async function http(
  path: string,
  cookie: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  assert(path.startsWith("/api/") && !path.includes("://"), "Only preprod API");
  const res = await fetch(BASE + path, {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(60000),
    headers: {
      ...(auth ? { authorization: auth } : {}),
      ...(cookie ? { cookie } : {}),
      ...(body === undefined || body instanceof FormData
        ? {}
        : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(method + " " + path.split("?")[0] + " returned " + res.status);
  return res.json();
}
async function preflight() {
  if (!local || command !== "preflight") assert.equal((await http("/api/health", "")).ok, true);
  const r = await one(
    "SELECT current_database() AS name, current_user AS role, EXISTS(SELECT 1 FROM schema_migrations WHERE name='0176_bundle_import_session_lock.sql') AS migrated",
    [],
  );
  assert.equal(r.name, local ? localDatabaseName : "onir_cms");
  assert.equal(r.migrated, true);
  assert.notEqual(
    r.role,
    "onir_app",
    "Use authorized fixture/migration connection; no role changes",
  );
  if (local) {
    const migrated = await one(
      "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name='0178_app_user_personal_two_factor.sql') AS ok",
      [],
    );
    assert.equal(migrated.ok, true, "Migration 0178 required");
    const rls = await one(
      `SELECT count(*)::int AS n FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relname=ANY($1::text[]) AND relrowsecurity`,
      [["fiches", "fiche_collectes", "business_views", "business_view_attachments"]],
    );
    assert.equal(rls.n, 4, "Expected RLS enabled on all four tested protected tables");
    const runtime = new Pool({ connectionString: local.runtime.toString(), max: 1 });
    try {
      const row = (
        await runtime.query(`SELECT current_database() AS name, current_user AS role,
        NOT rolsuper AND NOT rolbypassrls AND NOT EXISTS (
          SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace
          AND pg_has_role(current_user, relowner, 'MEMBER')
        ) AS safe FROM pg_roles WHERE rolname=current_user`)
      ).rows[0];
      assert.equal(row?.name, localDatabaseName);
      assert.equal(row?.role, "onir_app");
      assert.equal(row?.safe, true, "Runtime non-owner / NOBYPASSRLS required");
    } finally {
      await runtime.end();
    }
    console.log("PASS preflight: local database / migration 0178 / onir_app non-owner NOBYPASSRLS");
  }
}
async function createActors() {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    // Predetermined IDs, all generated here. Deferred membership triggers are respected.
    const org = randomUUID(),
      other = randomUUID();
    await c.query("INSERT INTO organizations(id,name) VALUES($1,$2),($3,$4)", [
      org,
      prefix + "-A",
      other,
      prefix + "-B",
    ]);
    const actors: any = {};
    for (const [name, tenant, role] of [
      ["admin", org, "admin"],
      ["reader", org, "lecteur"],
      ["other", other, "admin"],
    ] as const) {
      const id = randomUUID(),
        token = secret(),
        email = name + "-" + run + "@m07.example.test";
      await c.query(
        "INSERT INTO users(id,email,password_hash,role,must_change_password,is_super_admin,last_active_organization_id) VALUES($1,$2,$3,$4,false,false,$5)",
        [id, email, "fixture-disabled-password-" + secret(), role, tenant],
      );
      await c.query(
        "INSERT INTO organization_members(organization_id,user_id,role) VALUES($1,$2,$3)",
        [tenant, id, role],
      );
      await c.query(
        "INSERT INTO sessions(user_id,active_organization_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '6 hours')",
        [id, tenant, hashSessionToken(token)],
      );
      actors[name] = { id, tenant, cookie: "onirtech_session=" + token };
    }
    await c.query("COMMIT");
    state.orgs = [
      { id: org, name: prefix + "-A" },
      { id: other, name: prefix + "-B" },
    ];
    state.actors = actors;
    state.users = Object.values(actors).map((a: any) => a.id);
    persist();
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
  // Real API proves DB corresponds to HTTP application; do not use a super-admin session.
  await http("/api/links", state.actors.admin.cookie);
  if (local) {
    const r = await fetch(localOrigins[1] + "/api/links", {
      headers: { cookie: state.actors.admin.cookie },
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(r.status, 200, "Node 2 must see same fixture database");
  }
}
async function selectProvider() {
  const id = process.env.M07_PROVIDER_ID,
    model = process.env.M07_PROVIDER_MODEL;
  if (local) {
    assert(
      process.env.M07_LOCAL_ALLOW_REAL_AI === "yes",
      "Real provider not authorized for this local run",
    );
    assert(id && model, "Explicit local provider and model required");
  }
  assert(!!id === !!model, "Set both M07_PROVIDER_ID and M07_PROVIDER_MODEL or neither");
  const r = await db.query(
    `SELECT p.id, p.label, p.preset, m.model_id FROM ai_providers p JOIN ai_provider_models m ON m.provider_id=p.id
    WHERE p.archived_at IS NULL AND p.last_test_ok=true AND m.enabled AND
    (($1::uuid IS NULL AND p.default_model=m.model_id) OR (p.id=$1::uuid AND m.model_id=$2))
    ORDER BY CASE WHEN p.preset='deepseek' THEN 0 ELSE 1 END,p.last_test_at DESC NULLS LAST LIMIT 1`,
    [id ?? null, model ?? null],
  );
  const p = r.rows[0];
  if (!p)
    throw new Error(
      "No tested provider/default model; use providers command and choose an enabled real structured-capable model",
    );
  const org = state.actors.admin.tenant;
  // Existing native sharing feature: no copying API keys, no changes to other tenants.
  await db.query(
    "INSERT INTO ai_provider_grants(organization_id,provider_id,granted_by) VALUES($1,$2,$3)",
    [org, p.id, state.actors.admin.id],
  );
  await db.query(
    "INSERT INTO ai_model_grants(organization_id,provider_id,model_id,granted_by) VALUES($1,$2,$3,$4)",
    [org, p.id, p.model_id, state.actors.admin.id],
  );
  // Explicit usages, only in the new recipe tenant. Assistant has no fallback.
  await db.query(
    "INSERT INTO organization_ai_usage_defaults(organization_id,usage,target_kind,provider_id,model,updated_by) SELECT $1,u,'model',$2,$3,$4 FROM unnest(ARRAY['response','selection','assistant']::text[]) u ON CONFLICT(organization_id,usage) DO UPDATE SET target_kind=EXCLUDED.target_kind,provider_id=EXCLUDED.provider_id,model=EXCLUDED.model,cluster_id=NULL,updated_by=EXCLUDED.updated_by",
    [org, p.id, p.model_id, state.actors.admin.id],
  );
  state.provider = { id: p.id, model: p.model_id, label: p.label };
  persist();
}
const org = () => state.actors.admin.tenant as string;
const admin = () => state.actors.admin.id as string;
const cookie = () => state.actors.admin.cookie as string;
async function link(kind: string, registered = true, provider = false) {
  const token = secret(),
    label = prefix + "-" + kind;
  const row = await one(
    "INSERT INTO chat_links(organization_id,token_hash,type,label,created_by,surface,identification_mode,ai_provider_id,ai_model) VALUES($1,$2,'standard',$3,$4,'page',$5,$6,$7) RETURNING id",
    [
      org(),
      hashLinkToken(token),
      label,
      admin(),
      registered ? "registered" : "anonymous",
      provider ? state.provider.id : null,
      provider ? state.provider.model : null,
    ],
  );
  await db.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,$2),($1,'widget',false,'anonymous') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,identification_mode=EXCLUDED.identification_mode",
    [row.id, registered ? "registered" : "anonymous"],
  );
  return { id: row.id as string, token, label };
}
type Link = Awaited<ReturnType<typeof link>>;
async function config(l: Link, models: Record<string, unknown>) {
  const row = await one(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,mission,system_prompt,reply_max_tokens,information_sources) VALUES($1,$2,1,'inform',$3,1000,$4::jsonb) RETURNING id",
    [
      org(),
      l.id,
      "Réponds brièvement en français. Pour les données métier, reproduis exactement les valeurs présentes dans les sources autorisées, sans jamais inventer. Présente les sources pertinentes.",
      JSON.stringify({ dataSources: { models } }),
    ],
  );
  await db.query("UPDATE chat_links SET current_config_id=$1 WHERE id=$2 AND organization_id=$3", [
    row.id,
    l.id,
    org(),
  ]);
}
async function person(l: Link, name: string) {
  const email = name.toLowerCase() + "-" + l.id.slice(0, 8) + "-" + run + "@m07.example.test";
  const u = await one(
    "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES($1,'physique',$2,$3,$4) RETURNING id",
    [name, email, org(), l.id],
  );
  await db.query(
    "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
    [org(), u.id, l.id],
  );
  const password = local ? secret() + "Aa1!" : null;
  await db.query(
    "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,$5,now())",
    [
      u.id,
      org(),
      l.id,
      email,
      password ? hashAppUserPassword(password) : "fixture-disabled-password-" + secret(),
    ],
  );
  if (local && password) {
    const response = await fetch(BASE + "/api/app-auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: l.token, email, password }),
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 200, "Real fixture login failed");
    assert.equal((await response.json()).step, "authenticated", "Fixture login must authenticate");
    const c = response.headers
      .getSetCookie()
      .map((v) => v.split(";")[0])
      .find((v) => v?.startsWith("app_user_session="));
    assert(c, "Real fixture session cookie missing");
    return {
      id: u.id as string,
      cookie: c,
      email,
      password,
      marker: "m07" + run + name.toLowerCase() + l.id.slice(0, 5),
    };
  }
  const t = secret();
  await db.query(
    "INSERT INTO app_user_sessions(organization_id,app_user_id,link_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '6 hours')",
    [org(), u.id, l.id, hash(t)],
  );
  return {
    id: u.id as string,
    cookie: "app_user_session=" + t,
    marker: "m07" + run + name.toLowerCase() + l.id.slice(0, 5),
  };
}
type Person = Awaited<ReturnType<typeof person>>;
async function model(kind: string, fields: unknown[], owner: boolean, mode = "index") {
  const key = "m07_" + run + "_" + kind.replaceAll("-", "_");
  const id = (
    await one(
      "INSERT INTO fiche_collectes(organization_id,key,label,fields,ownership_policy,retrieval) VALUES($1,$2,$2,$3::jsonb,$4,$5::jsonb) RETURNING id",
      [
        org(),
        key,
        JSON.stringify(fields),
        owner ? "owner" : "shared",
        JSON.stringify({
          mode,
          indexFields: fields
            .filter((f: any) => ["text", "number"].includes(f.type))
            .map((f: any) => ({ name: f.name, label: f.label })),
          maxCandidates: 40,
          maxResults: 5,
        }),
      ],
    )
  ).id as string;
  await db.query(
    "INSERT INTO fiche_collecte_versions(fiche_collecte_id,version,key,label,fields) VALUES($1,1,$2,$2,$3::jsonb)",
    [id, key, JSON.stringify(fields)],
  );
  return { id, key };
}
type Model = Awaited<ReturnType<typeof model>>;
function field(name: string, type: string) {
  return { name, label: name, type, required: false };
}
async function record(m: Model, data: Record<string, unknown>, owner?: { l: Link; p: Person }) {
  const definition = await fixtureFicheDefinition(db, org(), m.id);
  return withFicheAccess(
    owner
      ? { kind: "registered", organizationId: org(), linkId: owner.l.id, appUserId: owner.p.id }
      : { kind: "backoffice", organizationId: org() },
    () =>
      pgFicheRepository(db).create(org(), {
        conversationId: null,
        appUserId: null,
        createdBy: owner ? null : admin(),
        ficheCollecteId: m.id,
        ficheKey: m.key,
        definition,
        scopeMode: "global",
        data,
      }),
  );
}
const def = (
  name: string,
  type: BusinessViewParameterDefinition["type"],
  source: "runtime" | "assistant" = "runtime",
): BusinessViewParameterDefinition => ({
  name,
  label: name,
  type,
  required: false,
  nullable: true,
  allowedSources: [source],
});
const pred = (f: string, p: string, op: string) => ({
  kind: "compare",
  op,
  left: { kind: "field", field: f },
  right: { kind: "param", name: p },
});
async function buildPlan(
  m: Model,
  columns: string[],
  definitions: BusinessViewParameterDefinition[],
  predicate: unknown[],
  testVariables: Record<string, unknown>,
) {
  const scope = { type: "models" as const, ids: [m.id] };
  const { catalog } = await loadBusinessViewCatalog(db, org(), scope);
  const plan: any = {
    dslVersion: 1,
    kind: "plan",
    testVariables,
    plan: {
      source: { modelId: m.id },
      select: columns.map((f) => ({ alias: f, expr: { kind: "field", field: f } })),
      where: predicate,
      parameters: definitions,
      limit: 10,
    },
  };
  const c = compileBusinessViewPlan({
    plan,
    catalog,
    organizationId: org(),
    parameterValues: testVariables as any,
  });
  assert(c.ok, "Fixture plan compile failed: " + (!c.ok ? JSON.stringify(c.errors) : ""));
  return { scope, plan, compiled: c.value };
}
async function view(
  m: Model,
  kind: string,
  columns: string[],
  defs: BusinessViewParameterDefinition[],
  preds: unknown[],
  values: Record<string, unknown>,
) {
  const p = await buildPlan(m, columns, defs, preds, values),
    c = p.compiled;
  const v = await pgBusinessViewRepository(db).create({
    organizationId: org(),
    title: prefix + "-" + kind,
    question:
      kind === "assistant"
        ? "Calcul M07 : mes lignes de ventes, filtrées par categorie"
        : "Recette technique " + kind,
    scope: p.scope,
    scopeHash: JSON.stringify(p.scope),
    dslVersion: 1,
    plan: p.plan,
    testVariables: values,
    runtimeDefaults: {},
    compiledSql: c.sql,
    planHash: c.planHash,
    sqlHash: c.sqlHash,
    compilerVersion: c.compilerVersion,
    modelVersions: c.modelVersions,
    status: "active",
    createdBy: admin(),
  });
  return {
    ...p,
    id: v.id,
    contractVersion: v.parameterContractVersion ?? 1,
    contractHash: v.parameterContractHash!,
    semanticHash: v.parameterSemanticHash!,
  };
}
async function attach(
  l: Link,
  v: { id: string },
  columns: string[],
  defs: BusinessViewParameterDefinition[],
  surfaces: string[],
  defaults = {},
) {
  const r = await http("/api/business-views/" + v.id + "/attachments", cookie(), {
    chatLinkId: l.id,
    surfaces,
    enabled: true,
    exposedColumns: columns,
    parameterBindings: defs.flatMap((d) =>
      (d.allowedSources ?? []).map((source) => ({ parameter: d.name, source })),
    ),
    runtimeDefaults: defaults,
    cacheTtlSeconds: 0,
  });
  assert(r.attachment?.id);
  return r.attachment.id as string;
}
async function platform(l: Link, key: string) {
  // Never modify the released package. Pin the actual installed platform version.
  const r = await db.query(
    "SELECT t.id,v.version FROM visual_templates t JOIN visual_template_versions v ON v.template_id=t.id WHERE t.owner_organization_id IS NULL AND t.key=$1 AND v.disabled_at IS NULL AND ($2::text IS NULL OR v.version=$2) ORDER BY v.created_at DESC LIMIT 1",
    [key, local ? (key === "starter" ? "1.14.0" : "4.48.0") : null],
  );
  const v = r.rows[0];
  if (!v) return null;
  await db.query(
    "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [org(), v.id],
  );
  await setTemplate(l, v.id, v.version);
  return { id: v.id as string, version: v.version as string, key };
}
async function setTemplate(l: Link, id: string, version: string) {
  await db.query(
    "UPDATE chat_link_channels SET visual_template_id=$1,visual_template_version=$2 WHERE link_id=$3 AND channel='page' AND EXISTS(SELECT 1 FROM chat_links WHERE id=$3 AND organization_id=$4)",
    [id, version, l.id, org()],
  );
}
async function uploadPhoto(m: Model) {
  const form = new FormData();
  form.set("fichier", new Blob([png], { type: "image/png" }), "m07.png");
  form.set("ficheCollecteId", m.id);
  form.set("fieldPath", "photo");
  const r = await http("/api/fiches/resource", cookie(), form);
  assert(typeof r.key === "string" && r.key.startsWith("orgs/" + org() + "/"));
  state.storageKeys.push({ key: r.key, namespace: "fiche-resource" });
  persist();
  return r.key as string;
}
async function ui() {
  const l = await link("ui", false);
  await config(l, {});
  const cols = ["categorie", "total", "actif"],
    m = await model(
      "ui",
      [field("categorie", "text"), field("total", "number"), field("actif", "boolean")],
      false,
    );
  for (const data of [
    { categorie: "A", total: 100, actif: true },
    { categorie: "B", total: 200, actif: false },
    { categorie: "", total: 0, actif: false },
  ])
    await record(m, data);
  const defs = [def("categorie", "string"), def("minimum", "number"), def("actif", "boolean")],
    ps = [
      pred("categorie", "categorie", "eq"),
      pred("total", "minimum", "gte"),
      pred("actif", "actif", "eq"),
    ],
    test = { categorie: "A", minimum: 0, actif: false };
  const v = await view(m, "ui", cols, defs, ps, test);
  const attachment = await attach(l, v, cols, defs, ["page"], {
    categorie: null,
    minimum: 0,
    actif: false,
  });
  const p = await view(m, "promotion", cols, defs, ps, test);
  const promoteAttach = await attach(l, p, cols, defs, ["page"]);
  const rv = await view(m, "revalidation", cols, defs, ps, test);
  const revalidateAttach = await attach(l, rv, cols, defs, ["page"]);
  return {
    link: l,
    view: v.id,
    attachment,
    promotion: p.id,
    promoteAttach,
    revalidation: rv.id,
    revalidateAttach,
  };
}
async function search(kind: "legacy" | "v2" | "revocation") {
  const l = await link(kind, true, true),
    a = await person(l, "Alice"),
    b = await person(l, "Bob");
  const m = await model(
    kind,
    [field("nom", "text"), field("prix", "number"), field("photo", "image")],
    true,
    kind === "v2" ? "search_v2" : "index",
  );
  for (const p of [a, b])
    await record(m, { nom: "basket " + p.marker, prix: p === a ? 101 : 202 }, { l, p });
  await config(l, {
    [m.key]: {
      enabled: true,
      mode: "all",
      ficheIds: [],
      fieldUsage: {
        nom: "context_and_source",
        prix: "context_and_source",
        photo: "context_and_source",
      },
    },
  });
  return { link: l, alice: a, bob: b, model: m };
}
async function assistant(key: "starter" | "immersive", suffix = "") {
  const l = await link("assistant-" + key + suffix, true, true),
    a = await person(l, "Alice"),
    b = await person(l, "Bob");
  const m = await model(
    "assistant_" + key + suffix,
    [field("categorie", "text"), field("nom", "text"), field("total", "number")],
    true,
  );
  for (const p of [a, b])
    for (const cat of ["A", "B"])
      await record(
        m,
        { categorie: cat, nom: p.marker + cat, total: cat === "B" ? 200 : 100 },
        { l, p },
      );
  // No normal information source: an OFF response cannot learn the markers via Search.
  await config(l, {});
  const ds = [def("categorie", "string", "assistant")];
  const v = await view(
    m,
    "assistant",
    ["categorie", "nom", "total"],
    ds,
    [pred("categorie", "categorie", "eq")],
    { categorie: "B" },
  );
  const attachment = await attach(l, v, ["categorie", "nom", "total"], ds, ["chat"]);
  const template = await platform(l, key);
  return { link: l, alice: a, bob: b, model: m, view: v.id, attachment, template };
}
async function host() {
  const l = await link("host", true, true),
    a = await person(l, "Alice"),
    b = await person(l, "Bob");
  const m = await model("host", [field("nom", "text"), field("photo", "file")], true);
  const photo = await uploadPhoto(m);
  await record(m, { nom: "basket " + a.marker, photo }, { l, p: a });
  await record(m, { nom: "basket " + b.marker }, { l, p: b });
  await config(l, {
    [m.key]: {
      enabled: true,
      mode: "all",
      ficheIds: [],
      fieldUsage: { nom: "context_and_source", photo: "context_and_source" },
    },
  });
  const privateView = await view(m, "lazy-owner", ["nom"], [], [], {});
  const privateAttach = await attach(l, privateView, ["nom"], [], ["page"]);
  const sm = await model("eager", [field("nom", "text")], false);
  const shared = "shared" + run;
  await record(sm, { nom: shared });
  const sv = await view(sm, "eager-shared", ["nom"], [], [], {});
  const sa = await attach(l, sv, ["nom"], [], ["page"]);
  const tag = "onirtech-template-m07-" + run;
  // Minimal private template, uses actual frame protocol, never mocks ctx.data.
  const entry = `customElements.define(${JSON.stringify(tag)},class extends HTMLElement{
    constructor(){super();this.attachShadow({mode:"open"});this.shadowRoot.innerHTML='<h2>Recette Host M07</h2><div id="eager"></div><button id="lazy">Charger privé</button><div id="result"></div><div id="resources"></div>';
    this.shadowRoot.getElementById("lazy").onclick=async()=>{const r=await this.ctx.data.load("prive");this.shadowRoot.getElementById("result").textContent=r.status==="ok"?JSON.stringify(r.data.rows):r.code;};}
    set onirtechContext(v){this.ctx=v;if(!v)return;const r=this.shadowRoot;
    r.getElementById("eager").textContent=JSON.stringify(v.resources?.data?.public_eager?.rows??[]);
    const out=r.getElementById("resources");out.replaceChildren();
    const walk=(x)=>{if(!x||typeof x!=="object")return;for(const y of Object.values(x)){if(typeof y==="string"&&y.startsWith("/api/chat/source-resource?")){const a=document.createElement("button");a.textContent="Ressource privée";a.onclick=()=>this.ctx.actions.openMedia(new URL(y,${JSON.stringify(BASE)}).href);out.append(a);}else if(y&&typeof y==="object")walk(y);}};
    walk(v.state?.messages??[]);}
    get onirtechContext(){return this.ctx;}
  });`;
  const integrity = "sha256-" + createHash("sha256").update(entry).digest("base64");
  const contract = (key: string, loading: string) => ({
    key,
    label: key,
    provider: "business_view",
    version: 1,
    loading,
    inputs: [],
    schema: {
      type: "object",
      additionalProperties: true,
      properties: { rowCount: { type: "integer" } },
    },
  });
  const manifest = {
    schemaVersion: 1,
    kind: "template",
    id: "m07-host-" + run,
    name: prefix + " Host",
    version: "1.0.0",
    description: local ? "Recette de qualification locale" : "Recette locale à la préproduction",
    publisher: { id: "recette", name: "Recette", trustLevel: "community" },
    compatibility: { hostProtocol: "onirtech.template-host.v1" },
    ui: { mode: "iframe", element: tag, entry: "./index.js", shadowDom: "open", integrity },
    identificationModes: ["registered"],
    capabilities: ["data", "messages", "media"],
    network: [],
    data: { contracts: [contract("public_eager", "eager"), contract("prive", "lazy")] },
  };
  const zip = zipSync({
    "onirtech.template.json": strToU8(JSON.stringify(manifest)),
    "index.js": strToU8(entry),
  });
  const form = new FormData();
  form.set("fichier", new Blob([Buffer.from(zip)], { type: "application/zip" }), "m07-host.zip");
  const r = await http("/api/organization/visual-templates/import", cookie(), form);
  const template = r.template.id as string;
  assert(template);
  state.hostTemplate = template;
  persist();
  for (const [key, attachmentId] of [
    ["public_eager", sa],
    ["prive", privateAttach],
  ])
    await http("/api/visual-templates/" + template + "/fiche-data-bindings", cookie(), {
      provider: "business_view",
      version: "1.0.0",
      contractKey: key,
      linkId: l.id,
      surface: "page",
      attachmentId,
    });
  await setTemplate(l, template, "1.0.0");
  return {
    link: l,
    alice: a,
    bob: b,
    model: m,
    shared,
    template,
    photoSha: createHash("sha256").update(png).digest("hex"),
  };
}
async function incompatible() {
  const l = await link("incompatible", false);
  await config(l, {});
  const m = await model("incompatible", [field("total", "number")], false);
  await record(m, { total: 100 });
  const old = [def("minimum", "number")],
    newer = [def("minimum", "integer")];
  const v = await view(m, "incompatible", ["total"], old, [pred("total", "minimum", "gte")], {
    minimum: 1.5,
  });
  const attachment = await attach(l, v, ["total"], old, ["page"], { minimum: 1.5 });
  const next = await buildPlan(m, ["total"], newer, [pred("total", "minimum", "gte")], {
    minimum: 1,
  });
  const pub = planParameterContractPublication(
    {
      version: v.contractVersion,
      definitions: old,
      runtimeDefaults: {},
      contractHash: v.contractHash,
      semanticHash: v.semanticHash,
    },
    newer,
    {},
  );
  assert(pub.changed && pub.status === "incompatible");
  // No API for editing an existing plan in this HEAD. Publish a genuine, computed
  // incompatible snapshot into this NEW fixture in one transaction, not a forged hash.
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO business_view_parameter_contracts(business_view_id,organization_id,version,contract,contract_hash,semantic_hash,compatibility_status,created_by) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8)",
      [
        v.id,
        org(),
        pub.version,
        JSON.stringify({
          definitions: newer,
          runtimeDefaults: {},
          planHash: next.compiled.planHash,
        }),
        pub.contractHash,
        pub.semanticHash,
        pub.status,
        admin(),
      ],
    );
    const r = await c.query(
      "UPDATE business_views SET plan=$3::jsonb,test_variables=$4::jsonb,plan_hash=$5,compiled_sql=$6,sql_hash=$7,parameter_contract_version=$8,parameter_contract_hash=$9,parameter_semantic_hash=$10 WHERE id=$1 AND organization_id=$2",
      [
        v.id,
        org(),
        JSON.stringify(next.plan),
        JSON.stringify({ minimum: 1 }),
        next.compiled.planHash,
        next.compiled.sql,
        next.compiled.sqlHash,
        pub.version,
        pub.contractHash,
        pub.semanticHash,
      ],
    );
    assert.equal(r.rowCount, 1);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
  return { link: l, view: v.id, attachment, version: pub.version };
}
async function group(name: string, fn: () => Promise<any>) {
  try {
    state.groups[name] = await fn();
    console.log("SETUP OK", name);
  } catch (e) {
    state.errors[name] = e instanceof Error ? e.message : "Fixture error";
    console.error("SETUP FAILED", name, state.errors[name]);
  } finally {
    persist();
  }
}
async function cleanup() {
  const x = JSON.parse(readFileSync(file, "utf8"));
  assert(
    x.base === BASE &&
      /^RECETTE-M07-[a-f0-9]{10}$/.test(x.prefix) &&
      x.prefix === "RECETTE-M07-" + x.run,
    "Wrong manifest",
  );
  assert(process.env.M07_CLEANUP_CONFIRM === x.run, "Confirm exact run via M07_CLEANUP_CONFIRM");
  assert(
    x.orgs.length === 2 && x.users.length === 3,
    "Incomplete manifest; do not delete automatically",
  );
  const ids = x.orgs.map((o: any) => o.id);
  const rows = (await db.query("SELECT id,name FROM organizations WHERE id=ANY($1::uuid[])", [ids]))
    .rows;
  assert(
    rows.length === 2 &&
      rows.every(
        (r) =>
          x.orgs.some((o: any) => o.id === r.id && o.name === r.name) &&
          [x.prefix + "-A", x.prefix + "-B"].includes(r.name),
      ),
    "Organization mismatch",
  );
  const members = (
    await db.query(
      "SELECT organization_id,user_id FROM organization_members WHERE organization_id=ANY($1::uuid[]) OR user_id=ANY($2::uuid[])",
      [ids, x.users],
    )
  ).rows;
  assert(
    members.length === 3 &&
      members.every((r) => ids.includes(r.organization_id) && x.users.includes(r.user_id)),
    "Unexpected membership: abort",
  );
  const users = (await db.query("SELECT id,email FROM users WHERE id=ANY($1::uuid[])", [x.users]))
    .rows;
  assert(
    users.length === 3 &&
      users.every((r) =>
        ["admin", "reader", "other"].some((n) => r.email === n + "-" + x.run + "@m07.example.test"),
      ),
    "Unexpected users: abort",
  );
  // The fixture credentials have no usable password. Revoke the exact test sessions first,
  // before storage deletion, so nothing new can be uploaded while cleaning.
  const assets = (
    await db.query(
      "SELECT a.storage_key FROM visual_template_assets a JOIN visual_template_versions v ON v.id=a.version_id JOIN visual_templates t ON t.id=v.template_id WHERE t.owner_organization_id=ANY($1::uuid[])",
      [ids],
    )
  ).rows;
  const resources = (
    await db.query(
      "SELECT storage_key FROM fiche_resources WHERE organization_id=ANY($1::uuid[])",
      [ids],
    )
  ).rows;
  const keys: { key: string; namespace?: "fiche-resource" }[] = [
    ...assets.map((r) => ({ key: r.storage_key, namespace: undefined })),
    ...resources.map((r) => ({ key: r.storage_key, namespace: "fiche-resource" as const })),
    ...(x.storageKeys ?? []),
  ];
  assert(
    keys.every(
      (k) =>
        ids.some((id: string) => k.key.startsWith("orgs/" + id + "/")) && !k.key.includes(".."),
    ),
    "Unexpected storage key: abort",
  );
  // Storage configuration must be that of the preprod nodes (not local defaults).
  if (keys.length)
    assert(
      process.env.M07_STORAGE_MATCH === "preprod-confirmed",
      "Load actual preprod storage environment before cleanup",
    );
  // Check every key belongs only to this dedicated run; no global scans or deletion.
  await db.query(
    "DELETE FROM sessions WHERE user_id=ANY($1::uuid[]) AND active_organization_id=ANY($2::uuid[])",
    [x.users, ids],
  );
  await db.query(
    "UPDATE app_user_sessions SET revoked_at=now() WHERE organization_id=ANY($1::uuid[]) AND revoked_at IS NULL",
    [ids],
  );
  for (const k of new Map<string, { key: string; namespace?: "fiche-resource" }>(
    keys.map((k) => [k.key, k]),
  ).values())
    await mediaStorage().remove(k.key, k.namespace);
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    // Remove links first to respect the conversation/config FK order, then the new tenant.
    // If an unexpected constraint rejects cleanup, roll back instead of disabling it.
    await c.query("DELETE FROM conversations WHERE organization_id=ANY($1::uuid[])", [ids]);
    await c.query("DELETE FROM chat_links WHERE organization_id=ANY($1::uuid[])", [ids]);
    await c.query("DELETE FROM users WHERE id=ANY($1::uuid[]) AND email LIKE $2", [
      x.users,
      "%" + x.run + "@m07.example.test",
    ]);
    const r = await c.query(
      "DELETE FROM organizations WHERE id=ANY($1::uuid[]) AND name=ANY($2::text[])",
      [ids, x.orgs.map((o: any) => o.name)],
    );
    assert.equal(r.rowCount, 2);
    await c.query("COMMIT");
    console.log(
      "CLEANUP OK",
      x.run,
      "two dedicated tenants only, assets",
      new Set(keys.map((k) => k.key)).size,
    );
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
async function main() {
  await preflight();
  if (command === "preflight" && local) return;
  if (command === "cleanup") {
    await cleanup();
    return;
  }
  if (command === "providers") {
    const r = await db.query(
      "SELECT p.id,p.label,p.preset,m.model_id,(p.default_model=m.model_id) AS is_default FROM ai_providers p JOIN ai_provider_models m ON m.provider_id=p.id WHERE p.archived_at IS NULL AND p.last_test_ok=true AND m.enabled ORDER BY p.label,is_default DESC,m.model_id",
    );
    console.table(r.rows);
    return;
  }
  assert.equal(command, "seed");
  assert(
    !existsSync(file),
    "Manifest already exists. Keep existing run or choose a new M07_FIXTURE_FILE; no implicit reset",
  );
  persist();
  await createActors();
  await group("ui", ui);
  if (!local) await group("incompatible", incompatible);
  await group("provider", selectProvider);
  if (state.provider) {
    if (!local) await group("legacy", () => search("legacy"));
    await group("v2", () => search("v2"));
    if (!local) await group("revocation", () => search("revocation"));
    await group("starter", () => assistant("starter"));
    await group("immersive", () => assistant("immersive"));
    if (local) {
      await group("starter_off", () => assistant("starter", "-off"));
      await group("immersive_off", () => assistant("immersive", "-off"));
    }
    await group("host", host);
  } else
    for (const k of local
      ? ["v2", "starter", "immersive", "starter_off", "immersive_off", "host"]
      : ["legacy", "v2", "revocation", "starter", "immersive", "host"])
      state.errors[k] = "No real provider grant (provider setup failed)";
  state.status = "ready";
  persist();
  console.log(
    "M07 fixture run",
    run,
    "org",
    org(),
    "groups",
    Object.keys(state.groups)
      .filter((k) => state.groups[k] !== undefined)
      .join(","),
  );
  if (Object.keys(state.errors).length) process.exitCode = 2; // partial manifest usable by independent tests
}
main()
  .catch((e) => {
    console.error("M07 setup:", e instanceof Error ? e.message : "failure");
    process.exitCode = 1;
  })
  .finally(() => db.end());
