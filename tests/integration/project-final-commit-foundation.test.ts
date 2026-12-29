import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { Session } from "@/application/ports/session-repository";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { PREVIEW_TTL_MS } from "@/infrastructure/chatbot-bundle/preview-receipt";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import {
  commitFinalProjectPlan,
  type ProjectFinalCommitMaterializer,
  type ProjectFinalCommitOptions,
} from "@/infrastructure/project-bundle/commit-final-plan";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { finalPlanSideEffects } from "../helpers/project-final-plan-db";
import { functionalChoices } from "../helpers/project-functional";
import { png } from "../helpers/project-operational-resolution";
import { makeB3DbFixture } from "../helpers/project-operational-resolution-db";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
let mediaDir: string;
let secret: string;
const envKeys = [
  "SESSION_SECRET",
  "ONIR_BUSINESS_VIEW_CHAT",
  "ONIR_FICHE_OWNERSHIP",
  "STORAGE_DRIVER",
  "MEDIA_DIR",
  "RUNTIME_CACHE_ENABLED",
] as const;
const previous = new Map(envKeys.map((key) => [key, process.env[key]]));
const supplied = new Map([["logo-png", png]]);

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.ONIR_UI05C3D1_ALLOW_RESET !== "1" ||
    url.pathname !== "/onir_ui05c3d1_test" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    throw Error("Base locale jetable onir_ui05c3d1_test et ONIR_UI05C3D1_ALLOW_RESET=1 requis");
  secret = randomBytes(32).toString("hex");
  process.env.SESSION_SECRET = secret;
  process.env.ONIR_BUSINESS_VIEW_CHAT = "true";
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  process.env.STORAGE_DRIVER = "disk";
  process.env.RUNTIME_CACHE_ENABLED = "false";
  mediaDir = await mkdtemp(join(tmpdir(), "onir-ui05c3d1-"));
  process.env.MEDIA_DIR = mediaDir;
  owner = await setupDb("0179_project_template_catalog.sql");
  expect(
    (await owner.query("SELECT to_regclass('public.project_final_plan_commits') AS table_name"))
      .rows[0],
  ).toEqual({ table_name: null });
  await owner.query(
    await readFile("src/infrastructure/db/migrations/0180_project_final_plan_commits.sql", "utf8"),
  );
  await owner.query("INSERT INTO schema_migrations(name) VALUES($1)", [
    "0180_project_final_plan_commits.sql",
  ]);
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 6 });
  expect(
    (
      await runtime.query(`SELECT current_user AS role, rolsuper, rolbypassrls,
        row_security_active('public.organizations'::regclass) AS filtered,
        row_security_active('public.fiches'::regclass) AS records_filtered,
        (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tableowner=current_user AND tablename IN ('organizations','chat_links','chatbot_bundle_import_results','project_final_plan_commits')) AS owned
        FROM pg_roles WHERE rolname=current_user`)
    ).rows[0],
  ).toEqual({
    role: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    filtered: true,
    records_filtered: true,
    owned: 0,
  });
  await owner.query(`CREATE TABLE project_final_commit_test_probe (
    id uuid PRIMARY KEY, organization_id uuid NOT NULL, project_id uuid NOT NULL
  ); GRANT SELECT, INSERT, UPDATE, DELETE ON project_final_commit_test_probe TO onir_app;`);
});

afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

type Scenario = Awaited<ReturnType<typeof makeScenario>>;

async function countFor(
  table: "project_final_commit_test_probe" | "chatbot_bundle_audit" | "project_final_plan_commits",
  org: string,
): Promise<number> {
  const row = (
    await owner.query<{ n: number }>(
      `SELECT count(*)::int n FROM ${table} WHERE organization_id=$1`,
      [org],
    )
  ).rows[0];
  if (!row) throw Error("count fixture missing");
  return row.n;
}
const probeCount = (org: string) => countFor("project_final_commit_test_probe", org);
const auditCount = (org: string) => countFor("chatbot_bundle_audit", org);
const journalCount = (org: string) => countFor("project_final_plan_commits", org);
function materializer(
  options: {
    fail?: boolean;
    afterWrite?: (
      ctx: Parameters<ProjectFinalCommitMaterializer>[0],
      projectId: string,
    ) => Promise<void>;
  } = {},
): ProjectFinalCommitMaterializer {
  return async (ctx) => {
    const projectId = randomUUID();
    await ctx.client.query(
      "INSERT INTO project_final_commit_test_probe(id,organization_id,project_id) VALUES($1,$2,$3)",
      [randomUUID(), ctx.actor.organizationId, projectId],
    );
    if (options.afterWrite) await options.afterWrite(ctx, projectId);
    if (options.fail) throw new Error("Forced materialization failure");
    return { projectId };
  };
}

async function makeScenario() {
  const a = await makeOrganization(owner, `C3D1 A ${randomUUID()}`);
  const b = await makeOrganization(owner, `C3D1 B ${randomUUID()}`);
  const c = await makeOrganization(owner, `C3D1 C ${randomUUID()}`);
  const f = await makeB3DbFixture(owner, a, b, c, mediaDir);
  const userId = await makeUser(owner, `${randomUUID()}@c3d1.example.test`);
  await addMembership(owner, a, userId, "admin");
  const tokenHash = randomBytes(32).toString("hex");
  const sessionRow = (
    await owner.query<{ id: string }>(
      "INSERT INTO sessions(token_hash,user_id,active_organization_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
      [tokenHash, userId, a],
    )
  ).rows[0];
  if (!sessionRow) throw Error("session fixture missing");
  const actor: Actor = { id: userId, organizationId: a, role: "admin", isSuperAdmin: false };
  const session: Session = {
    id: sessionRow.id,
    tokenHash,
    userId,
    activeOrganizationId: a,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    createdAt: new Date().toISOString(),
  };
  const deps = projectPreviewDependencies(true, runtime);
  const sign = async (planHash: string) =>
    issueProjectPlanReceipt(sessionSecret(), { actor, sessionId: session.id, planHash });
  const body0 = { bundle: f.bundle, choices: [] };
  const first = await resolveProjectFinalPlan(
    deps,
    actor,
    session.id,
    JSON.stringify(body0),
    supplied,
    sign,
  );
  if (!first.ok) throw Error(`Initial preview failed: ${JSON.stringify(first.issues)}`);
  const choices = functionalChoices(first.draft);
  const body = { bundle: f.bundle, basisHash: first.draft.basisHash, choices };
  const review = await resolveProjectFinalPlan(
    deps,
    actor,
    session.id,
    JSON.stringify(body),
    supplied,
    sign,
  );
  if (!review.ok || review.plan.status !== "confirmation_required")
    throw Error(
      `Expected confirmable review: ${JSON.stringify(review.ok ? review.plan : review.issues)}`,
    );
  const confirmed = await resolveProjectFinalPlan(
    deps,
    actor,
    session.id,
    JSON.stringify({ ...body, confirmPlanHash: review.plan.planHash }),
    supplied,
    sign,
  );
  if (!confirmed.ok || confirmed.plan.status !== "confirmed_requires_secrets")
    throw Error("Expected confirmed plan with deferred secret slots");
  const requiredSecretRefs = confirmed.plan.requiredSecretRefs;
  if (requiredSecretRefs.length === 0) throw Error("Fixture requires at least one deferred slot");
  const rawInput = {
    bundle: f.bundle,
    choices,
    basisHash: first.draft.basisHash,
    planHash: review.plan.planHash,
    confirmation: confirmed.plan.confirmation,
    idempotencyKey: randomUUID(),
    secretValues: requiredSecretRefs.map((ref, index) => ({
      ref,
      value: `fixture-secret-${index}`,
    })),
  };
  return { a, b, c, f, actor, session, rawInput, plan: confirmed.plan };
}

function options(
  _sc: Scenario,
  materialize: ProjectFinalCommitMaterializer,
): ProjectFinalCommitOptions {
  return { route: "bundle_import", materialize, supplied };
}

describe("C3-D1 project provisioning transaction foundation", () => {
  it("upgrades 0179→0180 and enforces RLS, minimal privileges and SQL uniqueness", async () => {
    expect((await owner.query("SELECT max(name) latest FROM schema_migrations")).rows[0]).toEqual({
      latest: "0180_project_final_plan_commits.sql",
    });
    const table = (
      await owner.query(`SELECT c.relrowsecurity,
        (SELECT count(*)::int FROM pg_policies p WHERE p.tablename='project_final_plan_commits') AS policies,
        (SELECT array_agg(confrelid::regclass::text ORDER BY 1) FROM pg_constraint
          WHERE conrelid='public.project_final_plan_commits'::regclass AND contype='f') AS fks,
        (SELECT count(*)::int FROM pg_constraint
          WHERE conrelid='public.project_final_plan_commits'::regclass AND contype='u') AS uniques
        FROM pg_class c WHERE c.oid='public.project_final_plan_commits'::regclass`)
    ).rows[0];
    expect(table).toEqual({
      relrowsecurity: true,
      policies: 1,
      fks: ["organizations"],
      uniques: 1,
    });
    expect(
      (
        await runtime.query(`SELECT
          has_table_privilege(current_user,'project_final_plan_commits','SELECT') AS s,
          has_table_privilege(current_user,'project_final_plan_commits','INSERT') AS i,
          has_table_privilege(current_user,'project_final_plan_commits','UPDATE') AS u,
          has_table_privilege(current_user,'project_final_plan_commits','DELETE') AS d`)
      ).rows[0],
    ).toEqual({ s: true, i: true, u: false, d: false });

    const insert = (org: string, key: string, plan: string) =>
      owner.query(
        `INSERT INTO project_final_plan_commits
          (organization_id, actor_id, idempotency_key, session_id, route, request_mac,
           plan_hash, project_id, required_actions, result)
         VALUES ($1,$2,$3,$4,'bundle_import',$5,$6,$7,ARRAY['links:import'],'{"projectVersion":1}'::jsonb)`,
        [org, randomUUID(), key, randomUUID(), "a".repeat(64), plan, randomUUID()],
      );
    const uniqueOrg = await makeOrganization(owner, `C3D1 unique ${randomUUID()}`);
    const sharedPlan = `sha256:${"9".repeat(64)}`;
    await insert(uniqueOrg, randomUUID(), sharedPlan);
    await expect(insert(uniqueOrg, randomUUID(), sharedPlan)).rejects.toMatchObject({
      code: "23505",
    });

    const isoA = await makeOrganization(owner, `C3D1 RLS A ${randomUUID()}`);
    const isoB = await makeOrganization(owner, `C3D1 RLS B ${randomUUID()}`);
    await insert(isoA, randomUUID(), `sha256:${"7".repeat(64)}`);
    await insert(isoB, randomUUID(), `sha256:${"8".repeat(64)}`);
    const visible = async (tenant: string) => {
      const c = await runtime.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.organization_id',$1,true)", [tenant]);
        const rows = await c.query<{ organization_id: string }>(
          "SELECT organization_id FROM project_final_plan_commits WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id",
          [[isoA, isoB]],
        );
        await c.query("COMMIT");
        return rows.rows.map((r) => r.organization_id);
      } finally {
        c.release();
      }
    };
    expect(await visible(isoA)).toEqual([isoA]);
    expect(await visible(isoB)).toEqual([isoB]);
    const c = await runtime.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.organization_id',$1,true)", [isoA]);
      await expect(
        c.query(
          `INSERT INTO project_final_plan_commits
            (organization_id, actor_id, idempotency_key, session_id, route, request_mac,
             plan_hash, project_id, required_actions, result)
           VALUES ($1,$2,$3,$4,'bundle_import',$5,$6,$7,ARRAY['links:import'],'{}'::jsonb)`,
          [
            isoB,
            randomUUID(),
            randomUUID(),
            randomUUID(),
            "b".repeat(64),
            `sha256:${"6".repeat(64)}`,
            randomUUID(),
          ],
        ),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("commits once, replays read-only, and refuses key/plan reuse without business or storage writes", async () => {
    const sc = await makeScenario();
    const counts = await sc.f.counts();
    const facts = await sc.f.facts();
    const side = await finalPlanSideEffects(owner, mediaDir);
    const first = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      sc.rawInput,
      options(sc, materializer()),
    );
    expect(first).toMatchObject({
      resultVersion: 1,
      projectVersion: 1,
      planHash: sc.rawInput.planHash,
      operationCount: sc.plan.operations.length,
      warnings: [],
      replayed: false,
    });
    expect(first.projectId).toMatch(/^[a-f0-9-]{36}$/);
    expect(await probeCount(sc.a)).toBe(1);
    expect(await journalCount(sc.a)).toBe(1);
    expect(await auditCount(sc.a)).toBe(1);
    const rows = await owner.query<{
      request_mac: string;
      session_id: string;
      route: string;
      plan_hash: string;
      project_id: string;
      required_actions: string[];
      result: Record<string, unknown>;
    }>(
      "SELECT request_mac, session_id, route, plan_hash, project_id, required_actions, result FROM project_final_plan_commits WHERE organization_id=$1",
      [sc.a],
    );
    const row = rows.rows[0];
    if (!row) throw Error("journal fixture missing");
    expect(row.request_mac).toMatch(/^[a-f0-9]{64}$/);
    expect(row.session_id).toBe(sc.session.id);
    expect(row.route).toBe("bundle_import");
    expect(row.plan_hash).toBe(sc.rawInput.planHash);
    expect(row.project_id).toBe(first.projectId);
    expect(row.required_actions).toEqual(expect.arrayContaining(["links:import", "links:create"]));
    expect(row.result).toEqual({
      resultVersion: 1,
      projectVersion: 1,
      projectId: first.projectId,
      planHash: sc.rawInput.planHash,
      operationCount: sc.plan.operations.length,
      warnings: [],
    });
    const storedText = JSON.stringify(row.result);
    expect(storedText).not.toContain("fixture-secret");
    expect(storedText).not.toContain("Hôtel Horizon");
    expect(await sc.f.counts()).toEqual(counts);
    expect(await sc.f.facts()).toEqual(facts);
    expect(await finalPlanSideEffects(owner, mediaDir)).toEqual(side);

    const replay = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      {
        ...sc.rawInput,
        confirmation: { expiresAt: new Date(0).toISOString(), proof: "0".repeat(64) },
      },
      options(sc, materializer()),
    );
    expect(replay).toEqual({ ...first, replayed: true });
    expect(await probeCount(sc.a)).toBe(1);
    expect(await journalCount(sc.a)).toBe(1);
    expect(await auditCount(sc.a)).toBe(1);
    expect(await sc.f.counts()).toEqual(counts);
    expect(await sc.f.facts()).toEqual(facts);
    expect(await finalPlanSideEffects(owner, mediaDir)).toEqual(side);

    const changedSecret = sc.rawInput.secretValues.map((slot, index) =>
      index === 0 ? { ...slot, value: `${slot.value}-different` } : slot,
    );
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        { ...sc.rawInput, secretValues: changedSecret },
        options(sc, materializer()),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        { ...sc.rawInput, idempotencyKey: randomUUID() },
        options(sc, materializer()),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      commitFinalProjectPlan(runtime, sc.actor, sc.session, sc.rawInput, {
        ...options(sc, materializer()),
        route: "ai_creation",
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      commitFinalProjectPlan(runtime, sc.actor, sc.session, sc.rawInput, {
        ...options(sc, materializer()),
        supplied: new Map([["logo-png", Buffer.from("different-supplied-bytes")]]),
      }),
    ).rejects.toMatchObject({ status: 409 });
    const secondSessionToken = randomBytes(32).toString("hex");
    const secondSessionRow = (
      await owner.query<{ id: string }>(
        "INSERT INTO sessions(token_hash,user_id,active_organization_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
        [secondSessionToken, sc.actor.id, sc.a],
      )
    ).rows[0];
    if (!secondSessionRow) throw Error("second session fixture missing");
    const secondSession: Session = {
      ...sc.session,
      id: secondSessionRow.id,
      tokenHash: secondSessionToken,
    };
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        secondSession,
        sc.rawInput,
        options(sc, materializer()),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await probeCount(sc.a)).toBe(1);
    expect(await journalCount(sc.a)).toBe(1);
    expect(await auditCount(sc.a)).toBe(1);
    expect(await sc.f.counts()).toEqual(counts);
    expect(await sc.f.facts()).toEqual(facts);
    expect(await finalPlanSideEffects(owner, mediaDir)).toEqual(side);
  });

  it("refuses an invalid or expired receipt before invoking the materializer", async () => {
    for (const mode of ["invalid", "expired"] as const) {
      const sc = await makeScenario();
      const counts = await sc.f.counts();
      const facts = await sc.f.facts();
      const side = await finalPlanSideEffects(owner, mediaDir);
      let called = false;
      const mat: ProjectFinalCommitMaterializer = async (ctx) => {
        called = true;
        return materializer()(ctx);
      };
      const confirmation =
        mode === "invalid"
          ? { ...sc.rawInput.confirmation, proof: "f".repeat(64) }
          : issueProjectPlanReceipt(
              sessionSecret(),
              { actor: sc.actor, sessionId: sc.session.id, planHash: sc.rawInput.planHash },
              Date.now() - PREVIEW_TTL_MS - 1000,
            );
      await expect(
        commitFinalProjectPlan(
          runtime,
          sc.actor,
          sc.session,
          { ...sc.rawInput, confirmation },
          options(sc, mat),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(called).toBe(false);
      expect(await probeCount(sc.a)).toBe(0);
      expect(await journalCount(sc.a)).toBe(0);
      expect(await auditCount(sc.a)).toBe(0);
      expect(await sc.f.counts()).toEqual(counts);
      expect(await sc.f.facts()).toEqual(facts);
      expect(await finalPlanSideEffects(owner, mediaDir)).toEqual(side);
    }
  });

  it("refuses modified plan observations and a changed request plan before any materialization", async () => {
    const stale = await makeScenario();
    await stale.f.disable();
    const staleCounts = await stale.f.counts();
    const staleFacts = await stale.f.facts();
    let called = false;
    await expect(
      commitFinalProjectPlan(
        runtime,
        stale.actor,
        stale.session,
        stale.rawInput,
        options(stale, async (ctx) => {
          called = true;
          return materializer()(ctx);
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(called).toBe(false);
    expect(await probeCount(stale.a)).toBe(0);
    expect(await journalCount(stale.a)).toBe(0);
    expect(await stale.f.counts()).toEqual(staleCounts);
    expect(await stale.f.facts()).toEqual(staleFacts);

    const changed = await makeScenario();
    const modifiedBundle = JSON.parse(JSON.stringify(changed.rawInput.bundle)) as {
      spec: { metadata: { name: string } };
    };
    modifiedBundle.spec.metadata.name = "Modified project";
    await expect(
      commitFinalProjectPlan(
        runtime,
        changed.actor,
        changed.session,
        { ...changed.rawInput, bundle: modifiedBundle },
        options(changed, materializer()),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await probeCount(changed.a)).toBe(0);
    expect(await journalCount(changed.a)).toBe(0);
  });

  it("refuses a revoked session, revoked membership or changed role and enforces tenant isolation", async () => {
    const revokedMembership = await makeScenario();
    await owner.query("DELETE FROM organization_members WHERE organization_id=$1 AND user_id=$2", [
      revokedMembership.a,
      revokedMembership.actor.id,
    ]);
    await expect(
      commitFinalProjectPlan(
        runtime,
        revokedMembership.actor,
        revokedMembership.session,
        revokedMembership.rawInput,
        options(revokedMembership, materializer()),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await probeCount(revokedMembership.a)).toBe(0);
    expect(await journalCount(revokedMembership.a)).toBe(0);

    const changedRole = await makeScenario();
    await owner.query(
      "UPDATE organization_members SET role='lecteur' WHERE organization_id=$1 AND user_id=$2",
      [changedRole.a, changedRole.actor.id],
    );
    await expect(
      commitFinalProjectPlan(
        runtime,
        changedRole.actor,
        changedRole.session,
        changedRole.rawInput,
        options(changedRole, materializer()),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await probeCount(changedRole.a)).toBe(0);
    expect(await journalCount(changedRole.a)).toBe(0);

    const revokedNew = await makeScenario();
    await owner.query("DELETE FROM sessions WHERE id=$1", [revokedNew.session.id]);
    await expect(
      commitFinalProjectPlan(
        runtime,
        revokedNew.actor,
        revokedNew.session,
        revokedNew.rawInput,
        options(revokedNew, materializer()),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await probeCount(revokedNew.a)).toBe(0);
    expect(await journalCount(revokedNew.a)).toBe(0);

    const sc = await makeScenario();
    const first = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      sc.rawInput,
      options(sc, materializer()),
    );
    await owner.query("DELETE FROM sessions WHERE id=$1", [sc.session.id]);
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        sc.rawInput,
        options(sc, materializer()),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await probeCount(sc.a)).toBe(1);
    expect(await journalCount(sc.a)).toBe(1);
    expect(
      (
        await owner.query(
          "SELECT project_id FROM project_final_commit_test_probe WHERE organization_id=$1",
          [sc.a],
        )
      ).rows,
    ).toEqual([{ project_id: first.projectId }]);

    const other = await makeScenario();
    const otherUser = await makeUser(owner, `${randomUUID()}@c3d1-b.example.test`);
    await addMembership(owner, other.b, otherUser, "admin");
    const otherToken = randomBytes(32).toString("hex");
    const otherSessionRow = (
      await owner.query<{ id: string }>(
        "INSERT INTO sessions(token_hash,user_id,active_organization_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
        [otherToken, otherUser, other.b],
      )
    ).rows[0];
    if (!otherSessionRow) throw Error("other session fixture missing");
    const otherActor: Actor = {
      id: otherUser,
      organizationId: other.b,
      role: "admin",
      isSuperAdmin: false,
    };
    const otherSession: Session = {
      id: otherSessionRow.id,
      tokenHash: otherToken,
      userId: otherUser,
      activeOrganizationId: other.b,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    await expect(
      commitFinalProjectPlan(
        runtime,
        otherActor,
        otherSession,
        sc.rawInput,
        options(sc, materializer()),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await probeCount(other.b)).toBe(0);
    expect(await journalCount(other.b)).toBe(0);
    expect(await probeCount(sc.a)).toBe(1);
    expect(await journalCount(sc.a)).toBe(1);
  });

  it("rolls back every write when materialization fails, then allows one clean retry", async () => {
    const sc = await makeScenario();
    const counts = await sc.f.counts();
    const facts = await sc.f.facts();
    const side = await finalPlanSideEffects(owner, mediaDir);
    await expect(
      commitFinalProjectPlan(
        runtime,
        sc.actor,
        sc.session,
        sc.rawInput,
        options(sc, materializer({ fail: true })),
      ),
    ).rejects.toThrow("Forced materialization failure");
    expect(await probeCount(sc.a)).toBe(0);
    expect(await journalCount(sc.a)).toBe(0);
    expect(await auditCount(sc.a)).toBe(0);
    expect(await sc.f.counts()).toEqual(counts);
    expect(await sc.f.facts()).toEqual(facts);
    expect(await finalPlanSideEffects(owner, mediaDir)).toEqual(side);

    const auditFailure = await makeScenario();
    const auditCounts = await auditFailure.f.counts();
    const auditFacts = await auditFailure.f.facts();
    await owner.query(`CREATE FUNCTION c3d1_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.organization_id='${auditFailure.a}'::uuid THEN RAISE EXCEPTION 'forced audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER c3d1_fail_audit BEFORE INSERT ON chatbot_bundle_audit FOR EACH ROW EXECUTE FUNCTION c3d1_fail_audit();`);
    try {
      await expect(
        commitFinalProjectPlan(
          runtime,
          auditFailure.actor,
          auditFailure.session,
          auditFailure.rawInput,
          options(auditFailure, materializer()),
        ),
      ).rejects.toThrow("forced audit failure");
      expect(await probeCount(auditFailure.a)).toBe(0);
      expect(await journalCount(auditFailure.a)).toBe(0);
      expect(await auditCount(auditFailure.a)).toBe(0);
      expect(await auditFailure.f.counts()).toEqual(auditCounts);
      expect(await auditFailure.f.facts()).toEqual(auditFacts);
    } finally {
      await owner.query(
        "DROP TRIGGER c3d1_fail_audit ON chatbot_bundle_audit; DROP FUNCTION c3d1_fail_audit();",
      );
    }
    const auditRetry = await commitFinalProjectPlan(
      runtime,
      auditFailure.actor,
      auditFailure.session,
      auditFailure.rawInput,
      options(auditFailure, materializer()),
    );
    expect(auditRetry.replayed).toBe(false);
    expect(await probeCount(auditFailure.a)).toBe(1);
    expect(await journalCount(auditFailure.a)).toBe(1);
    expect(await auditCount(auditFailure.a)).toBe(1);

    const retried = await commitFinalProjectPlan(
      runtime,
      sc.actor,
      sc.session,
      sc.rawInput,
      options(sc, materializer()),
    );
    expect(retried.replayed).toBe(false);
    expect(await probeCount(sc.a)).toBe(1);
    expect(await journalCount(sc.a)).toBe(1);
    expect(await auditCount(sc.a)).toBe(1);
  });

  it("serializes concurrent same-key and same-plan-different-key commits without double materialization", async () => {
    const sameKey = await makeScenario();
    const sameResults = await Promise.allSettled([
      commitFinalProjectPlan(
        runtime,
        sameKey.actor,
        sameKey.session,
        sameKey.rawInput,
        options(sameKey, materializer()),
      ),
      commitFinalProjectPlan(
        runtime,
        sameKey.actor,
        sameKey.session,
        sameKey.rawInput,
        options(sameKey, materializer()),
      ),
    ]);
    expect(sameResults.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of sameResults) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ status: 409 });
    }
    expect(await probeCount(sameKey.a)).toBe(1);
    expect(await journalCount(sameKey.a)).toBe(1);

    const diffKeys = await makeScenario();
    const secondKey = randomUUID();
    const diffResults = await Promise.allSettled([
      commitFinalProjectPlan(
        runtime,
        diffKeys.actor,
        diffKeys.session,
        diffKeys.rawInput,
        options(diffKeys, materializer()),
      ),
      commitFinalProjectPlan(
        runtime,
        diffKeys.actor,
        diffKeys.session,
        { ...diffKeys.rawInput, idempotencyKey: secondKey },
        options(diffKeys, materializer()),
      ),
    ]);
    expect(diffResults.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = diffResults.find((r) => r.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") expect(rejected.reason).toMatchObject({ status: 409 });
    expect(await probeCount(diffKeys.a)).toBe(1);
    expect(await journalCount(diffKeys.a)).toBe(1);
  });
});
