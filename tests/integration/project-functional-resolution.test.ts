import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectFunctional } from "@/application/use-cases/project-bundle/resolve-functional";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { makeFunctionalDbFixture } from "../helpers/project-functional-db";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c3b2_test" && process.env.ONIR_UI05C3B2_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C3-B2 requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C3B2 A");
  b = await makeOrganization(owner, "C3B2 B");
  c = await makeOrganization(owner, "C3B2 C");
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 1 });
  const {
    rows: [r],
  } = await runtime.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
    row_security_active('public.fiche_collectes'::regclass) AS models,
    row_security_active('public.fiche_collecte_versions'::regclass) AS histories,
    (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tableowner=current_user AND tablename IN ('fiche_collectes','fiche_collecte_versions','confidentialites','chat_links')) AS owned
    FROM pg_roles WHERE rolname=current_user`);
  expect(r).toEqual({
    role: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    models: true,
    histories: true,
    owned: 0,
  });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

it("C3-B2 real metadata targets: real functional graph, same snapshot and zero writes or usage", async () => {
  const f = await makeFunctionalDbFixture(owner, a, b, c);
  let snapshots = 0;
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    chatViewsEnabled: true,
    snapshot: (id, read) =>
      withBundleReadSnapshot(runtime, id, async (db) => {
        snapshots++;
        expect((await db.query("SHOW transaction_read_only")).rows[0]).toEqual({
          transaction_read_only: "on",
        });
        const query = vi.spyOn(db, "query");
        try {
          return await read({
            catalogue: pgProjectTemplateCatalogReader(db),
            models: pgFicheCollecteRepository(db, { bypassCache: true }),
            access: pgProjectAccessPreviewReader(db),
            bindings: pgProjectBindingPreviewReader(db),
            operational: pgProjectOperationalPreviewReader(db),
          });
        } finally {
          const sql = query.mock.calls.map((args) => String(args[0]));
          query.mockRestore();
          expect(sql.some((s) => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(s))).toBe(false);
          expect(
            sql.some((s) =>
              /api_key_|base_url|webhook_endpoints|webhook_deliveries|organization_ai_budgets|organization_ai_allocations|ai_usage_events|\bFROM\s+business_views\b|\bFROM\s+business_view_executions\b/i.test(
                s,
              ),
            ),
          ).toBe(false);
          // C2-D may inspect only the native storage-size aggregate, never
          // rows or data as a prospective target.
          for (const queryText of sql.filter((s) => /\bFROM\s+fiches\b/i.test(s)))
            expect(queryText).toMatch(/sum\(\(f.data->>'sizeBytes'\)::bigint\)/);
        }
      }),
  };
  const actor = (org: string) => ({
    id: "fixture",
    organizationId: org,
    role: "admin" as const,
    isSuperAdmin: false,
  });
  const run = (org: string, body: unknown) =>
    resolveProjectFunctional(deps, actor(org), JSON.stringify(body));
  const prepare = async (org: string, body: unknown) => {
    const r = await run(org, body);
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.structure.readyToProvision).toBe(false);
    expect(r.functional.readyToProvision).toBe(false);
    expect(r.structure).not.toHaveProperty("planHash");
    expect(r).not.toHaveProperty("structuralTargets");
    for (const privateValue of f.privateValues)
      expect(JSON.stringify(r)).not.toContain(privateValue);
    return r;
  };
  const select = async (org: string, bundle = f.bundle) => {
    const initial = await prepare(org, { bundle, choices: [] });
    const body = {
      bundle,
      basisHash: initial.draft.basisHash,
      choices: initial.draft.decisions.flatMap((d) =>
        d.state === "choice_required"
          ? d.allowedActions.map((action) => ({ key: d.key, action }))
          : [],
      ),
    };
    return { body, result: await prepare(org, body) };
  };
  const counts = await f.counters(),
    facts = await f.facts();
  const free = await select(a);
  expect(snapshots).toBe(2);
  expect(free.result.structure.status).toBe("targets_identified");
  expect(free.result.functional.status).toBe("candidates_checked");
  expect(free.result.functional.items.every((i) => i.state === "candidate_checked")).toBe(true);
  const other = await select(b);
  expect(other.result.functional.status).toBe("resolution_required");
  expect(other.result.functional.items.find((i) => i.subject.kind === "view")?.state).toBe(
    "resolution_required",
  );
  const absent = await select(c);
  expect(absent.result.functional.status).toBe("candidates_checked");
  expect(absent.result.structure.items.some((i) => i.state === "installation_candidate")).toBe(
    true,
  );
  expect(await run(b, free.body)).toMatchObject({ ok: false, status: 409 });
  const external = structuredClone(f.bundle);
  external.spec.records = [];
  external.spec.dependencies.recordReferences = [{ ref: f.foreignRow, modelRef: "sales-model" }];
  external.spec.project.config.informationSources.dataSources.models["sales-model"].recordRefs = [
    f.foreignRow,
  ];
  // The externally supplied ref may be echoed as a portable ref, never as
  // a discovered target. This separate call deliberately includes that ID.
  const observed = await run(a, { bundle: external, choices: [] });
  if (!observed.ok) throw Error("external");
  const chosen = await run(a, {
    bundle: external,
    basisHash: observed.draft.basisHash,
    choices: observed.draft.decisions.flatMap((d) =>
      d.state === "choice_required"
        ? d.allowedActions.map((action) => ({ key: d.key, action }))
        : [],
    ),
  });
  if (!chosen.ok) throw Error("external choices");
  expect(chosen.functional.items.find((i) => i.subject.kind === "record")?.code).toBe(
    "record_explicit_mapping_required",
  );
  expect(chosen.functional.items.find((i) => i.subject.kind === "source_model")?.state).toBe(
    "resolution_required",
  );
  for (const v of f.privateValues.filter((v) => v !== f.foreignRow))
    expect(JSON.stringify(chosen)).not.toContain(v);
  expect(await f.counters()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.changeDefault();
  const changedFacts = await f.facts();
  expect(await run(a, free.body)).toMatchObject({ ok: false, status: 409 });
  const refreshed = await select(a);
  expect(refreshed.result.functional.functionalHash).not.toBe(
    free.result.functional.functionalHash,
  );
  expect(await select(b)).toEqual(other);
  expect(await select(c)).toEqual(absent);
  expect(await f.counters()).toEqual(counts);
  expect(await f.facts()).toEqual(changedFacts);
  expect(
    (
      await owner.query(
        "SELECT tokens_used::int FROM organization_ai_budgets WHERE organization_id=$1",
        [a],
      )
    ).rows[0],
  ).toEqual({ tokens_used: 73 });
});
