/**
 * M05 — HTTP against the existing two-node local M04B environment.
 * Fixture writes use the owner connection; every assertion on access/execution
 * uses real Next HTTP, never a mocked handler or the fixture DB role.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { Pool } from "pg";
import { withFicheAccess } from "../src/application/fiche-access-context";
import { loadBusinessViewCatalog } from "../src/application/use-cases/business-views/catalog-loader";
import { hashLinkToken } from "../src/domain/link-token";
import { pgBusinessViewRepository } from "../src/infrastructure/db/business-views/business-view-repository";
import { compileBusinessViewPlan } from "../src/infrastructure/db/business-views/compile-business-view";
import { pgFicheRepository } from "../src/infrastructure/db/fiche-repository";
import { pgFicheResourceRepository } from "../src/infrastructure/db/fiche-resource-repository";
import { diskMediaStorage } from "../src/infrastructure/storage/disk-media-storage";
import { signedSourceResourceUrl } from "../src/lib/conversation-source-token";
import { hashSessionToken } from "../src/lib/session-token";
import { sourceResourceDigest } from "../src/lib/source-resource-digest";
import { fixtureFicheDefinition } from "./lib/fixture-fiche-definition";

const A = "11111111-1111-1111-1111-111111111111",
  B = "22222222-2222-2222-2222-222222222222";
const link = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  token = "recette-m04b-token-a";
const alice = "a0000000-0000-0000-0000-000000000001",
  bob = "b0000000-0000-0000-0000-000000000002";
const template = process.env.M05_TEMPLATE_ID ?? "eac5aed5-5553-45b4-8f6a-323f0d2c6628";
const nonce = randomBytes(6).toString("hex");
const dbUrl = new URL(process.env.M05_FIXTURE_DATABASE_URL ?? "postgres://invalid");
assert(
  process.env.M05_ALLOW_LOCAL_FIXTURES === "yes",
  "Explicit local-fixture permission required",
);
assert(
  ["localhost", "127.0.0.1"].includes(dbUrl.hostname) &&
    dbUrl.port === "55460" &&
    dbUrl.pathname === "/onir_m04b_test",
  "Refusing non-M04B DB",
);
const db = new Pool({ connectionString: dbUrl.toString() });
const nodes = ["http://127.0.0.1:3310", "http://127.0.0.1:3311"];
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const cookieIds: { table: "sessions" | "app_user_sessions"; id: string }[] = [];
const results: {
  name: string;
  status: "PASS" | "FAIL" | "BLOCKED";
  detail?: string | undefined;
}[] = [];
const selected = new Set(process.argv.slice(2));
assert(
  [...selected].every((x) => ["chat", "sse", "runtime", "bundle", "resource"].includes(x)),
  "Unknown test group",
);
const enabled = (name: string) => selected.size === 0 || selected.has(name);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function one(sql: string, args: unknown[] = []) {
  const r = await db.query(sql, args);
  assert(r.rows.length === 1, "Expected one fixture row");
  return r.rows[0];
}
async function request(node: number, path: string, cookie = "", body?: unknown, method?: string) {
  assert(path.startsWith("/api/") && !path.includes("://"), "Local API only");
  const res = await fetch(nodes[node] + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "manual",
    signal: AbortSignal.timeout(60000),
  });
  const raw = await res.text();
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    data = undefined;
  }
  return { status: res.status, data, contentType: res.headers.get("content-type") ?? "", raw };
}
function ok(r: Awaited<ReturnType<typeof request>>, label: string) {
  assert(
    r.status >= 200 && r.status < 300,
    label + ": HTTP " + r.status + " " + (r.data?.code ?? ""),
  );
  assert(r.data !== undefined, label + ": expected JSON");
  return r.data;
}
function denied(r: Awaited<ReturnType<typeof request>>, label: string) {
  assert(
    [401, 403, 404, 410].includes(r.status),
    label + ": expected access denial, HTTP " + r.status,
  );
}
function report(name: string, status: "PASS" | "FAIL" | "BLOCKED", detail?: string) {
  results.push({ name, status, detail });
  console.log(status, name, detail ?? "");
}
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    report(name, "PASS");
  } catch (e) {
    report(name, "FAIL", e instanceof Error ? e.message : String(e));
  }
}
async function session(org: string, user?: string, userLink = link) {
  const t = randomBytes(32).toString("base64url");
  const table = user ? "app_user_sessions" : "sessions";
  const row = user
    ? await one(
        "INSERT INTO app_user_sessions(organization_id,app_user_id,link_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour') RETURNING id",
        [org, user, userLink, hash(t)],
      )
    : await one(
        "INSERT INTO sessions(user_id,active_organization_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
        [adminId, org, hashSessionToken(t)],
      );
  cookieIds.push({ table, id: row.id });
  return (user ? "app_user_session=" : "onirtech_session=") + t;
}
let adminId: string;
async function streamTest() {
  const aa = await session(A, alice),
    bb = await session(A, bob),
    op = await session(A);
  const started = ok(await request(0, "/api/chat/history/start", aa, { token }), "start Alice");
  const id = started.conversationId;
  assert(typeof id === "string");
  const path = "/api/chat/messages?conversationId=" + id;
  await test("history isolation before revocation", async () => {
    ok(await request(1, path, aa), "Alice history");
    denied(await request(1, path, bb), "Bob history");
    denied(await request(0, path), "anonymous history");
  });
  const ctl = new AbortController();
  let buffer = "",
    ended = false,
    readError: unknown;
  const first = "M05-before-" + nonce,
    second = "M05-after-" + nonce;
  const streamPath = "/api/chat/stream?conversationId=" + id;
  const timeout = setTimeout(() => ctl.abort(), 45000);
  try {
    const stream = await fetch(nodes[0] + streamPath, {
      headers: { cookie: aa },
      signal: ctl.signal,
    });
    assert.equal(stream.status, 200);
    assert(stream.headers.get("content-type")?.includes("text/event-stream"));
    assert(stream.body);
    const reader = stream.body.getReader(),
      decoder = new TextDecoder();
    const reading = (async () => {
      try {
        for (;;) {
          const p = await reader.read();
          if (p.done) {
            ended = true;
            return;
          }
          buffer += decoder.decode(p.value, { stream: true });
        }
      } catch (e) {
        readError = e;
      }
    })();
    try {
      await test("SSE positive control node2 -> node1", async () => {
        ok(
          await request(1, "/api/conversations/" + id + "/messages", op, { content: first }),
          "operator message",
        );
        for (let i = 0; i < 60 && !buffer.includes(first); i++) await sleep(100);
        assert(buffer.includes(first), "Positive live SSE marker missing");
      });
      const wasLive = buffer.includes(first);
      ok(await request(1, "/api/app-auth/logout", aa, {}), "logout");
      await test("revoked history, new SSE and history open", async () => {
        denied(await request(0, path, aa), "revoked messages");
        denied(
          await request(1, "/api/chat/history/open", aa, { token, conversationId: id }),
          "revoked history open",
        );
        const no = await fetch(nodes[1] + streamPath, {
          headers: { cookie: aa },
          signal: AbortSignal.timeout(5000),
        });
        assert([401, 403, 404, 410].includes(no.status), "New SSE allowed");
        await no.body?.cancel();
      });
      if (wasLive)
        await test("already-open SSE after logout", async () => {
          ok(
            await request(1, "/api/conversations/" + id + "/messages", op, { content: second }),
            "post-revocation operator message",
          );
          for (let i = 0; i < 80 && !ended && !readError && !buffer.includes(second); i++)
            await sleep(100);
          assert(!buffer.includes(second), "SECURITY: message delivered after revocation");
          assert(!readError, "Stream read error; not proof of authorization");
          assert(ended && !ctl.signal.aborted, "Server did not close the revoked SSE stream");
        });
      else report("already-open SSE after logout", "BLOCKED", "positive control failed");
    } finally {
      ctl.abort();
      await reading;
    }
  } finally {
    clearTimeout(timeout);
    ctl.abort();
  }
}
const def = (name: string, type: string) => ({
  name,
  type,
  required: false,
  nullable: true,
  allowedSources: ["runtime"],
});
const defs = [def("categorie", "string"), def("minimum", "number"), def("actif", "boolean")];
const defaults = { categorie: "A", minimum: null, actif: null };
type Fixture = {
  org: string;
  link: string;
  token: string;
  view: string;
  attachment: string;
  cookie: string;
  planHash: string;
};
async function fixture(org: string): Promise<Fixture> {
  const userCookie = await session(org);
  const key = "m05_live_" + nonce;
  const fields = [
    { name: "categorie", label: "Catégorie", type: "text", required: false },
    { name: "total", label: "Total", type: "number", required: false },
    { name: "actif", label: "Actif", type: "boolean", required: false },
  ];
  const model = await one(
    "INSERT INTO fiche_collectes(organization_id,key,label,fields,ownership_policy) VALUES($1,$2,$2,$3::jsonb,'shared') RETURNING id",
    [org, key, JSON.stringify(fields)],
  );
  await db.query(
    "INSERT INTO fiche_collecte_versions(fiche_collecte_id,version,key,label,fields) VALUES($1,1,$2,$2,$3::jsonb)",
    [model.id, key, JSON.stringify(fields)],
  );
  const definition = await fixtureFicheDefinition(db, org, model.id);
  const records = [
    { categorie: "A", total: 100, actif: true },
    { categorie: "B", total: 200, actif: false },
    { categorie: "", total: 0, actif: false },
  ];
  for (const data of records)
    await pgFicheRepository(db).create(org, {
      conversationId: null,
      appUserId: null,
      createdBy: adminId,
      ficheCollecteId: model.id,
      ficheKey: key,
      definition,
      scopeMode: "global",
      data,
    });
  const t = randomBytes(24).toString("hex");
  const l = await one(
    "INSERT INTO chat_links(organization_id,token_hash,type,label,created_by) VALUES($1,$2,'standard',$3,$4) RETURNING id",
    [org, hashLinkToken(t), key, adminId],
  );
  const cfg = await one(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,mission,information_sources) VALUES($1,$2,1,'inform','{\"dataSources\":{}}'::jsonb) RETURNING id",
    [org, l.id],
  );
  await db.query("UPDATE chat_links SET current_config_id=$1 WHERE id=$2", [cfg.id, l.id]);
  await db.query(
    "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [org, template],
  );
  await db.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode,visual_template_id,visual_template_version) VALUES($1,'page',true,'anonymous',$2,'1.0.0'),($1,'widget',false,'anonymous',NULL,NULL) ON CONFLICT(link_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,identification_mode=EXCLUDED.identification_mode,visual_template_id=EXCLUDED.visual_template_id,visual_template_version=EXCLUDED.visual_template_version",
    [l.id, template],
  );
  const scope = { type: "models" as const, ids: [model.id] };
  const { catalog } = await loadBusinessViewCatalog(db, org, scope);
  const pred = (field: string, name: string, op: string) => ({
    kind: "compare",
    op,
    left: { kind: "field", field },
    right: { kind: "param", name },
  });
  const planTest = { categorie: "A", minimum: 100, actif: true };
  const plan: any = {
    dslVersion: 1,
    kind: "plan",
    testVariables: planTest,
    plan: {
      source: { modelId: model.id },
      select: ["categorie", "total", "actif"].map((field) => ({
        alias: field,
        expr: { kind: "field", field },
      })),
      where: [
        pred("categorie", "categorie", "eq"),
        pred("total", "minimum", "gte"),
        pred("actif", "actif", "eq"),
      ],
      parameters: defs,
      limit: 10,
    },
  };
  const compiled = compileBusinessViewPlan({
    plan,
    catalog,
    organizationId: org,
    parameterValues: planTest,
  });
  assert(compiled.ok, "fixture compile " + (!compiled.ok ? JSON.stringify(compiled.errors) : ""));
  const c = compiled.value;
  const view = await pgBusinessViewRepository(db).create({
    organizationId: org,
    title: key,
    question: key,
    scope,
    scopeHash: JSON.stringify(scope),
    dslVersion: 1,
    plan,
    testVariables: defaults,
    runtimeDefaults: defaults,
    compiledSql: c.sql,
    planHash: c.planHash,
    sqlHash: c.sqlHash,
    compilerVersion: c.compilerVersion,
    modelVersions: c.modelVersions,
    status: "active",
    createdBy: adminId,
  });
  const a = ok(
    await request(0, "/api/business-views/" + view.id + "/attachments", userCookie, {
      chatLinkId: l.id,
      enabled: true,
      surfaces: ["page"],
      exposedColumns: ["categorie", "total", "actif"],
      parameterBindings: defs.map((d) => ({ parameter: d.name, source: "runtime" })),
      runtimeDefaults: {},
      cacheTtlSeconds: 0,
    }),
    "create attachment",
  ).attachment;
  assert(a?.id);
  ok(
    await request(0, "/api/visual-templates/" + template + "/fiche-data-bindings", userCookie, {
      provider: "business_view",
      version: "1.0.0",
      contractKey: "ventes",
      linkId: l.id,
      surface: "page",
      attachmentId: a.id,
    }),
    "publish template binding",
  );
  console.log("fixture", org, "link", l.id, "view", view.id, "attachment", a.id);
  return {
    org,
    link: l.id,
    token: t,
    view: view.id,
    attachment: a.id,
    cookie: userCookie,
    planHash: c.planHash,
  };
}
async function runtime(f: Fixture, p: Record<string, unknown>, n = 0, pinnedVersion?: number) {
  return request(n, "/api/business-views/runtime/execute", f.cookie, {
    attachmentId: f.attachment,
    chatLinkId: f.link,
    surface: "page",
    parameters: p,
    ...(pinnedVersion ? { pinnedVersion } : {}),
  });
}
const sort = (rows: any[]) => rows.map((r) => JSON.stringify(r)).sort();
function rows(data: any, expected: any[]) {
  assert.deepEqual(sort(data.rows), sort(expected));
  assert.equal(data.rowCount, expected.length);
  assert.equal(data.emptyResult, expected.length === 0);
}
async function parameters(f: Fixture) {
  const all = [
    ["A", 100, true],
    ["B", 200, false],
    ["", 0, false],
  ];
  const cases: [string, Record<string, unknown>, any[]][] = [
    ["absence/default", {}, [all[0]]],
    ["null explicit", { categorie: null }, all],
    ["empty string", { categorie: "" }, [all[2]]],
    ["zero", { categorie: null, minimum: 0 }, all],
    ["false", { categorie: null, actif: false }, [all[1], all[2]]],
    ["combined", { categorie: null, minimum: 100, actif: false }, [all[1]]],
    ["empty result", { categorie: "missing" }, []],
  ];
  for (const [name, input, expected] of cases)
    await test("runtime " + name, async () => {
      for (const node of [0, 1]) {
        const data = ok(await runtime(f, input, node), name).result;
        rows(data, expected);
        for (const [k, v] of Object.entries(input)) assert.deepEqual(data.resolvedParameters[k], v);
      }
    });
  // Manifest example only declares categorie; other inputs tested above via runtime.
  for (const [name, input, expected] of cases.slice(0, 3))
    await test("real template /api/chat/data " + name, async () => {
      const data = ok(
        await request(1, "/api/chat/data", "", {
          token: f.token,
          contract: "ventes",
          inputs: input,
        }),
        name,
      );
      assert.equal(data.status, "ok", data.code ?? "");
      assert.deepEqual(
        data.data.columns.map((c: any) => c.key),
        ["categorie", "total", "actif"],
      );
      rows(data.data, expected);
    });
}
async function versions(f: Fixture) {
  const route = "/api/business-views/" + f.view + "/parameter-defaults/promote";
  const before = ok(await runtime(f, {}), "v1").result;
  const v = before.contractVersion;
  await test("promotion HTTP creates snapshot v+1", async () => {
    ok(await request(0, route, f.cookie, { defaults: { categorie: "B" } }), "promote");
    const snapshot = await one(
      "SELECT version,contract FROM business_view_parameter_contracts WHERE business_view_id=$1 AND version=$2",
      [f.view, v + 1],
    );
    assert.equal(snapshot.contract.runtimeDefaults.categorie, "B");
    assert(snapshot.contract.planHash);
  });
  await test("old attachment current execution refused", async () => {
    const r = await runtime(f, {}, 1);
    assert.equal(r.status, 409);
    assert.equal(r.data.code, "ATTACHMENT_NEEDS_VALIDATION");
  });
  await test("pinned historical version keeps old defaults", async () => {
    const r = ok(await runtime(f, {}, 1, v), "pinned").result;
    assert.equal(r.contractVersion, v);
    rows(r, [["A", 100, true]]);
  });
  // Fault injection on this freshly generated LOCAL fixture only. Do not
  // disable the snapshot immutability trigger: replace the old row in a short
  // owner transaction, then restore it in finally.
  const snapshot = (
    await one(
      "SELECT to_jsonb(s) AS snapshot FROM business_view_parameter_contracts s WHERE organization_id=$1 AND business_view_id=$2 AND version=$3",
      [f.org, f.view, v],
    )
  ).snapshot;
  async function replaceSnapshot(value: unknown) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const removed = await client.query(
        "DELETE FROM business_view_parameter_contracts WHERE organization_id=$1 AND business_view_id=$2 AND version=$3",
        [f.org, f.view, v],
      );
      assert.equal(removed.rowCount, 1);
      await client.query(
        "INSERT INTO business_view_parameter_contracts SELECT * FROM jsonb_populate_record(NULL::business_view_parameter_contracts,$1::jsonb)",
        [JSON.stringify(value)],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async function expectPinnedRefusal() {
    for (const n of [0, 1]) {
      const r = await runtime(f, {}, n, v);
      assert.equal(r.status, 409);
      assert.equal(r.data.code, "CONTRACT_INCOMPATIBLE");
      assert(!r.data.result, "Historical results must not leak on refusal");
    }
  }
  for (const [label, invalid] of [
    [
      "snapshot without planHash",
      { ...snapshot, contract: { ...snapshot.contract, planHash: undefined } },
    ],
    [
      "snapshot with changed planHash",
      { ...snapshot, contract: { ...snapshot.contract, planHash: "fixture-different-plan" } },
    ],
    [
      "snapshot with changed contractHash",
      { ...snapshot, contract_hash: "fixture-invalid-contract" },
    ],
    [
      "snapshot with altered defaults",
      {
        ...snapshot,
        contract: {
          ...snapshot.contract,
          runtimeDefaults: { ...snapshot.contract.runtimeDefaults, categorie: "tampered" },
        },
      },
    ],
  ] as const) {
    await test("pinned historical refusal: " + label, async () => {
      await replaceSnapshot(invalid);
      try {
        await expectPinnedRefusal();
      } finally {
        await replaceSnapshot(snapshot);
      }
    });
  }
  await test("historical version refused after a real plan change", async () => {
    const original = await one(
      "SELECT plan, scope, plan_hash, compiled_sql, sql_hash FROM business_views WHERE id=$1 AND organization_id=$2",
      [f.view, f.org],
    );
    const plan = { ...original.plan, plan: { ...original.plan.plan, limit: 1 } };
    const { catalog } = await loadBusinessViewCatalog(db, f.org, original.scope);
    const compiled = compileBusinessViewPlan({
      plan,
      catalog,
      organizationId: f.org,
      parameterValues: plan.testVariables,
    });
    assert(compiled.ok, "Changed fixture plan failed compilation");
    assert.notEqual(compiled.value.planHash, original.plan_hash);
    const update =
      "UPDATE business_views SET plan=$3::jsonb, plan_hash=$4, compiled_sql=$5, sql_hash=$6 WHERE id=$1 AND organization_id=$2";
    await db.query(update, [
      f.view,
      f.org,
      JSON.stringify(plan),
      compiled.value.planHash,
      compiled.value.sql,
      compiled.value.sqlHash,
    ]);
    try {
      await expectPinnedRefusal();
    } finally {
      await db.query(update, [
        f.view,
        f.org,
        JSON.stringify(original.plan),
        original.plan_hash,
        original.compiled_sql,
        original.sql_hash,
      ]);
    }
    const restored = ok(await runtime(f, {}, 0, v), "restored historical plan").result;
    rows(restored, [["A", 100, true]]);
  });
  await test("revalidate HTTP and new version", async () => {
    ok(
      await request(
        1,
        "/api/business-views/" + f.view + "/attachments/" + f.attachment + "/revalidate",
        f.cookie,
        {},
      ),
      "revalidate",
    );
    const r = ok(await runtime(f, {}, 0), "new version").result;
    assert.equal(r.contractVersion, v + 1);
    rows(r, [["B", 200, false]]);
  });
  await test("old pin refused after revalidation", expectPinnedRefusal);
}
async function bundle(f: Fixture) {
  let g: Fixture | undefined;
  try {
    g = await fixture(B);
  } catch (e) {
    report("bundle target fixture", "FAIL", String(e));
  }
  const doc = ok(
    await request(0, "/api/links/" + f.link + "/export", f.cookie, {
      acknowledgeSensitiveContent: true,
      includeRecords: false,
      transport: "json",
    }),
    "export",
  );
  const binding = doc.bindings?.find((x: any) => x.mode === "business_view");
  assert(binding?.attachmentRef, "Export missing business_view binding");
  assert(!Object.hasOwn(binding, "runtimeDefaults"), "Export leaked runtime defaults");
  const envelope = (target?: string) => ({
    bundle: JSON.stringify(doc),
    bindingOptions: { businessViewTargets: target ? { [binding.attachmentRef]: target } : {} },
    dataOptions: {},
    webhookOptions: {},
  });
  async function preview(cookie: string, target?: string) {
    return request(1, "/api/links/import/preview", cookie, envelope(target));
  }
  async function ready(cookie: string, target: string) {
    const p = ok(await preview(cookie, target), "preview");
    assert.equal(
      p.status,
      "ready",
      "Preview not ready: " +
        JSON.stringify(
          p.decisions?.map((d: any) => ({ code: d.code, kind: d.kind, status: d.status })),
        ),
    );
    assert(p.planHash && p.confirmation);
    return p;
  }
  async function commit(cookie: string, target: string, p: any) {
    return request(0, "/api/links/import", cookie, {
      ...envelope(target),
      planHash: p.planHash,
      confirmation: p.confirmation,
      idempotencyKey: randomUUID(),
      secretValues: [],
    });
  }
  if (g) {
    const dest = g;
    await test("bundle target required and cross-org attachment rejected", async () => {
      for (const target of [undefined, f.attachment]) {
        const r = await preview(dest.cookie, target);
        assert(r.status < 500, "Server error during denial");
        assert(r.data?.status !== "ready", "Unsafe import ready");
      }
    });
    await test("bundle semantically equivalent local target across organizations", async () => {
      assert.notEqual(f.planHash, dest.planHash, "Fixture must really use distinct model IDs");
      const p = await ready(dest.cookie, dest.attachment);
      const r = ok(await commit(dest.cookie, dest.attachment, p), "cross-org commit");
      const loaded = await one(
        "SELECT a.business_view_id,b.organization_id FROM template_business_view_bindings b JOIN business_view_attachments a ON a.id=b.attachment_id WHERE b.link_id=$1 AND b.contract_key='ventes'",
        [r.linkId],
      );
      assert.equal(loaded.organization_id, B);
      assert.equal(loaded.business_view_id, dest.view);
    });
  }
  // Test same-org rollback independently: even if cross-org compatibility is broken,
  // the same-policy target provides a valid positive control.
  await test("bundle rollback: forced binding insertion error", async () => {
    const p = await ready(f.cookie, f.attachment);
    const count = async () =>
      await one(
        "SELECT (SELECT count(*) FROM chat_links WHERE organization_id=$1)::int links,(SELECT count(*) FROM business_view_attachments WHERE organization_id=$1)::int attachments,(SELECT count(*) FROM template_business_view_bindings WHERE organization_id=$1)::int bindings",
        [A],
      );
    const before = await count(),
      fn = "m05_fail_" + nonce;
    // Identifier derived only from cryptographic hex. Trigger scoped to this local org
    // and NEW links (never the source fixture). Removed in finally.
    await db.query(
      `CREATE SEQUENCE ${fn}_seq; GRANT USAGE ON SEQUENCE ${fn}_seq TO onir_app; CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${A}'::uuid AND NEW.link_id<>'${f.link}'::uuid THEN PERFORM nextval('${fn}_seq'); RAISE EXCEPTION 'M05 forced binding insert failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${fn} BEFORE INSERT ON template_business_view_bindings FOR EACH ROW EXECUTE FUNCTION ${fn}();`,
    );
    try {
      const r = await commit(f.cookie, f.attachment, p);
      assert(r.status >= 400, "Forced import unexpectedly succeeded");
      assert.equal(
        (await one("SELECT is_called FROM " + fn + "_seq")).is_called,
        true,
        "Forced insertion was never reached",
      );
      assert.deepEqual(await count(), before, "Partial import left rows");
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS ${fn} ON template_business_view_bindings; DROP FUNCTION IF EXISTS ${fn}(); DROP SEQUENCE IF EXISTS ${fn}_seq;`,
      );
    }
    const valid = await ready(f.cookie, f.attachment);
    const r = ok(await commit(f.cookie, f.attachment, valid), "positive commit after fault");
    assert(r.linkId);
    const bound = await one(
      "SELECT a.business_view_id FROM template_business_view_bindings b JOIN business_view_attachments a ON a.id=b.attachment_id WHERE b.link_id=$1 AND b.contract_key='ventes'",
      [r.linkId],
    );
    assert.equal(bound.business_view_id, f.view);
  });
}
// Self-contained storage-backed HTTP fixture: no provider IA, no pre-existing
// signed URL, no external storage. Use the same explicitly local disk on both nodes.
async function localResource() {
  const configuredDir = process.env.M05_LOCAL_MEDIA_DIR;
  if (!configuredDir || !process.env.SESSION_SECRET) {
    report(
      "real signed resource HTTP",
      "BLOCKED",
      "Set M05_LOCAL_MEDIA_DIR and the actual local SESSION_SECRET without logging them",
    );
    return;
  }
  assert.equal(
    process.env.STORAGE_DRIVER,
    "disk",
    "Disk-only fixture: both local servers must use STORAGE_DRIVER=disk",
  );
  assert.equal(process.env.ONIR_FICHE_OWNERSHIP, "true", "Local owner flag required");
  const directory = realpathSync(configuredDir);
  assert(directory.startsWith("/tmp/"), "Only a dedicated local /tmp media directory is allowed");
  const storage = diskMediaStorage(directory);
  const key = "m06_resource_" + nonce;
  const fields = [{ name: "photo", label: "Photo", type: "image", required: false }];
  const linkRow = await one(
    "INSERT INTO chat_links(organization_id,token_hash,type,label,created_by,surface,identification_mode) VALUES($1,$2,'standard',$3,$4,'page','registered') RETURNING id",
    [A, hashLinkToken(randomUUID()), key, adminId],
  );
  const linkId: string = linkRow.id;
  await db.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,'registered'),($1,'widget',false,'anonymous') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,identification_mode=EXCLUDED.identification_mode",
    [linkId],
  );
  const model = await one(
    "INSERT INTO fiche_collectes(organization_id,key,label,fields,ownership_policy) VALUES($1,$2,$2,$3::jsonb,'owner') RETURNING id",
    [A, key, JSON.stringify(fields)],
  );
  const config = await one(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,mission,information_sources) VALUES($1,$2,1,'inform',$3::jsonb) RETURNING id",
    [
      A,
      linkId,
      JSON.stringify({
        dataSources: {
          models: {
            [key]: {
              enabled: true,
              mode: "all",
              ficheIds: [],
              fieldUsage: { photo: "context_and_source" },
            },
          },
        },
      }),
    ],
  );
  await db.query("UPDATE chat_links SET current_config_id=$1 WHERE id=$2", [config.id, linkId]);
  async function person(name: string) {
    const email = (name + "-" + nonce + "@m06.example.test").toLowerCase();
    const app = await one(
      "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES($1,'physique',$2,$3,$4) RETURNING id",
      [name, email, A, linkId],
    );
    await db.query(
      "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
      [A, app.id, linkId],
    );
    await db.query(
      "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,'local-session-fixture',now())",
      [app.id, A, linkId, email],
    );
    return { id: app.id as string, cookie: await session(A, app.id, linkId) };
  }
  const pa = await person("Alice"),
    pb = await person("Bob");
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=",
    "base64",
  );
  const obj = storage.prepare({
    organizationId: A,
    namespace: "fiche-resource",
    contentType: "image/png",
    data: bytes,
  });
  await storage.putPrepared(obj, bytes);
  let ficheId: string | undefined;
  try {
    await pgFicheResourceRepository(db).register(A, obj.key, obj.contentType, obj.sizeBytes);
    const definition = await fixtureFicheDefinition(db, A, model.id);
    const fiche = await withFicheAccess(
      { kind: "registered", organizationId: A, linkId, appUserId: pa.id },
      () =>
        pgFicheRepository(db).create(A, {
          conversationId: null,
          appUserId: null,
          createdBy: null,
          ficheCollecteId: model.id,
          ficheKey: key,
          definition,
          scopeMode: "global",
          data: { photo: obj.key },
        }),
    );
    ficheId = fiche.id;
    const access = {
      organizationId: A,
      linkId,
      sourceId: fiche.id,
      modelKey: key,
      fieldKey: "photo",
      locator: "photo",
      digest: sourceResourceDigest(obj.key),
    };
    const path = signedSourceResourceUrl(access);
    const get = (n: number, cookie: string, p = path) =>
      fetch(nodes[n] + p, {
        headers: cookie ? { cookie } : {},
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
    async function deny(n: number, cookie: string, p = path) {
      const r = await get(n, cookie, p);
      assert(
        [401, 403, 404, 410].includes(r.status),
        "Private resource was not denied: " + r.status,
      );
      await r.body?.cancel();
    }
    await test("real private resource HTTP on both nodes, wrong owner and anonymous", async () => {
      for (const n of [0, 1]) {
        const r = await get(n, pa.cookie);
        assert.equal(r.status, 200);
        assert.equal(r.headers.get("cache-control"), "private, no-store");
        assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
        await deny(n, pb.cookie);
        await deny(n, "");
      }
    });
    await test("real private resource tampered/expired signed URL", async () => {
      const u = new URL(path, nodes[0]);
      const t = u.searchParams.get("t")!;
      const [expires, signature] = t.split(".");
      assert(signature);
      u.searchParams.set(
        "t",
        expires + "." + (signature[0] === "A" ? "B" : "A") + signature.slice(1),
      );
      await deny(0, pa.cookie, u.pathname + u.search);
      const now = Date.now;
      let expired: string;
      try {
        Date.now = () => now() - 2 * 60 * 60 * 1000;
        expired = signedSourceResourceUrl(access);
      } finally {
        Date.now = now;
      }
      await deny(1, pa.cookie, expired);
    });
    await test("signed resource replay after inter-node logout", async () => {
      ok(await request(0, "/api/app-auth/logout", pa.cookie, {}), "logout");
      await deny(1, pa.cookie);
      await deny(0, pa.cookie);
    });
  } finally {
    if (ficheId)
      await db.query("DELETE FROM fiches WHERE id=$1 AND organization_id=$2", [ficheId, A]);
    await db.query("DELETE FROM fiche_resources WHERE organization_id=$1 AND storage_key=$2", [
      A,
      obj.key,
    ]);
    await storage.remove(obj.key, "fiche-resource");
  }
}

type Case = {
  name: string;
  node: number;
  question: string;
  user: "alice" | "bob";
  expectedSource: string;
  forbiddenSource: string;
  modelKey?: string;
  expectedAbsent?: boolean;
};
async function configured() {
  const file = process.env.M05_LIVE_CASES;
  if (!file) {
    report("chat search V2/legacy + assistant flag", "BLOCKED", "M05_LIVE_CASES not supplied");
    return;
  }
  const spec = JSON.parse(readFileSync(file, "utf8")) as {
    chat?: Case[];
    resource?: { path: string; sha256: string };
  };
  for (const item of spec.chat ?? [])
    await test("chat " + item.name, async () => {
      assert([0, 1].includes(item.node));
      assert(item.expectedSource && item.forbiddenSource);
      const c = await session(A, item.user === "alice" ? alice : bob);
      const start = ok(
        await request(item.node, "/api/chat/history/start", c, { token }),
        "start chat",
      );
      const reply = ok(
        await request(item.node, "/api/chat", c, {
          conversationId: start.conversationId,
          content: item.question,
          clientMessageId: randomUUID(),
        }),
        "chat",
      );
      assert(reply.message, "No assistant response");
      const source = JSON.stringify(reply.message.sources ?? []);
      assert(!source.includes(item.forbiddenSource), "Forbidden source leaked");
      assert(
        !JSON.stringify(reply.message).includes(item.forbiddenSource),
        "Forbidden data leaked in response",
      );
      if (item.expectedAbsent) {
        assert(!source.includes(item.expectedSource), "Disabled source exposed");
        if (item.modelKey) assert(!source.includes(item.modelKey), "Disabled model exposed");
      } else {
        assert(source.includes(item.expectedSource), "Expected source absent");
        if (item.modelKey) assert(source.includes(item.modelKey), "Expected modelKey absent");
      }
    });
  if (!spec.chat?.length) report("chat search/assistant", "BLOCKED", "No chat cases configured");
  if (spec.resource)
    await test("real resource bytes, cross-user replay and logout", async () => {
      const { path, sha256 } = spec.resource!;
      assert(path.startsWith("/api/chat/source-resource?") && !path.includes("://"));
      assert(/^[a-f0-9]{64}$/.test(sha256));
      const a = await session(A, alice),
        b = await session(A, bob);
      const get = (n: number, c: string, p = path) =>
        fetch(nodes[n] + p, {
          headers: c ? { cookie: c } : {},
          redirect: "manual",
          signal: AbortSignal.timeout(10000),
        });
      const valid = await get(0, a);
      assert.equal(valid.status, 200);
      assert.equal(
        createHash("sha256")
          .update(Buffer.from(await valid.arrayBuffer()))
          .digest("hex"),
        sha256,
      );
      for (const c of [b, ""]) {
        const r = await get(1, c);
        assert([401, 403, 404, 410].includes(r.status));
        await r.body?.cancel();
      }
      ok(await request(1, "/api/app-auth/logout", a, {}), "logout");
      const revoked = await get(0, a);
      assert([401, 403, 404, 410].includes(revoked.status));
      await revoked.body?.cancel();
    });
}
async function main() {
  const orgs = (
    await db.query("SELECT id,name FROM organizations WHERE id=ANY($1::uuid[])", [[A, B]])
  ).rows;
  assert.equal(orgs.length, 2);
  assert(
    orgs.every((o) => String(o.name).startsWith("RECETTE-M04B")),
    "Local org names differ",
  );
  adminId = (await one("SELECT id FROM users WHERE email=$1", ["admin-m04b@example.com"])).id;
  for (const n of [0, 1]) {
    const r = ok(await request(n, "/api/health"), "health");
    assert.equal(r.ok, true);
  }
  console.log("M05 live run", nonce, "DB", dbUrl.pathname);
  // Run configured IA before operator intervention changes mode of Alice conversation.
  if (enabled("chat"))
    try {
      await configured();
    } catch (e) {
      report("configured chat/resource setup", "FAIL", String(e));
    }
  if (enabled("resource"))
    try {
      await localResource();
    } catch (e) {
      report("local resource setup", "FAIL", e instanceof Error ? e.message : String(e));
    }
  if (enabled("sse"))
    try {
      await streamTest();
    } catch (e) {
      report("SSE setup", "FAIL", String(e));
    }
  if (enabled("runtime") || enabled("bundle")) {
    let f: Fixture | undefined;
    try {
      f = await fixture(A);
    } catch (e) {
      report("runtime/bundle fixture", "FAIL", e instanceof Error ? e.message : String(e));
    }
    if (f) {
      if (enabled("bundle"))
        try {
          await bundle(f);
        } catch (e) {
          report("bundle setup/export", "FAIL", String(e));
        }
      if (enabled("runtime")) {
        await parameters(f);
        await versions(f);
      }
    } else {
      if (enabled("bundle")) report("bundle", "BLOCKED", "fixture failed");
      if (enabled("runtime")) report("parameters/versions", "BLOCKED", "fixture failed");
    }
  }
}
main()
  .catch((e) => report("preflight", "FAIL", e.message))
  .finally(async () => {
    for (const r of cookieIds)
      await db
        .query("DELETE FROM " + r.table + " WHERE id=$1", [r.id])
        .catch(() => report("session cleanup", "FAIL", r.table));
    await db.end();
    const exitCode = results.some((r) => r.status === "FAIL")
      ? 1
      : !results.length || results.some((r) => r.status === "BLOCKED")
        ? 2
        : 0;
    process.stdout.write(JSON.stringify({ run: nonce, results }, null, 2) + "\n", () =>
      process.exit(exitCode),
    );
  });
