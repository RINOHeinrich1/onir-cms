import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prepareProjectDecisionDraft } from "@/application/use-cases/project-bundle/prepare-decision-draft";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { makeOperationalDbFixture } from "../helpers/project-operational-db";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c3a_test" && process.env.ONIR_UI05C3A_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b1_test" && process.env.ONIR_UI05C3B1_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b2_test" && process.env.ONIR_UI05C3B2_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C3-A requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C3A A");
  b = await makeOrganization(owner, "C3A B");
  c = await makeOrganization(owner, "C3A C");
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 1 });
  const {
    rows: [r],
  } = await runtime.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
    row_security_active('public.business_views'::regclass) AS views,
    row_security_active('public.business_view_attachments'::regclass) AS attachments,
    row_security_active('public.template_business_view_bindings'::regclass) AS bindings,
    (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tableowner=current_user AND tablename IN ('business_views','business_view_attachments','template_business_view_bindings','template_fiche_data_bindings')) AS owned
    FROM pg_roles WHERE rolname=current_user`);
  expect(r).toEqual({
    role: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    views: true,
    attachments: true,
    bindings: true,
    owned: 0,
  });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

it("real native observations: explicit decisions, staleness and no writes", async () => {
  const f = await makeOperationalDbFixture(owner, a, b, c);
  const run = async (
    org: string,
    payload: unknown = { bundle: f.body, choices: [] },
    actorId = "fixture",
  ) =>
    prepareProjectDecisionDraft(
      {
        parse: parseProjectBundle,
        ownershipEnabled: true,
        snapshot: (id, read) =>
          withBundleReadSnapshot(runtime, id, async (db) => {
            const query = vi.spyOn(db, "query");
            const resolved = await read({
              catalogue: pgProjectTemplateCatalogReader(db),
              models: pgFicheCollecteRepository(db, { bypassCache: true }),
              access: pgProjectAccessPreviewReader(db),
              bindings: pgProjectBindingPreviewReader(db),
              operational: pgProjectOperationalPreviewReader(db),
            });
            const sql = query.mock.calls.map((args) => String(args[0]));
            expect(sql.some((s) => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(s))).toBe(false);
            expect(
              sql.some((s) =>
                /api_key_|base_url|webhook_endpoints|webhook_deliveries|organization_ai_budgets|organization_ai_allocations|ai_usage_events/i.test(
                  s,
                ),
              ),
            ).toBe(false);
            query.mockRestore();
            return resolved;
          }),
      },
      { id: actorId, organizationId: org, role: "admin", isSuperAdmin: false },
      JSON.stringify(payload),
    );
  const prepare = async (org: string, payload?: unknown) => {
    const r = await run(org, payload);
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.draft.readyToProvision).toBe(false);
    expect(r.preview.readyToProvision).toBe(false);
    expect(r.draft).not.toHaveProperty("planHash");
    expect(r).not.toHaveProperty("spec");
    for (const text of f.privateValues) expect(JSON.stringify(r)).not.toContain(text);
    return r;
  };
  const counts = await f.counts(),
    facts = await f.facts();
  const graphCounts = async () =>
    (
      await owner.query(`SELECT
    (SELECT count(*) FROM business_views) AS views,
    (SELECT count(*) FROM business_view_attachments) AS attachments,
    (SELECT count(*) FROM template_business_view_bindings) AS bv,
    (SELECT count(*) FROM template_fiche_data_bindings) AS fiche`)
    ).rows[0];
  const graph = await graphCounts();
  const before = await prepare(a),
    pb = await prepare(b),
    pc = await prepare(c);
  expect(before.draft.status).toBe("blocked");
  expect(pb.draft.status).toBe("blocked");
  expect(pc.draft.status).toBe("blocked");
  await f.grant();
  const current = await prepare(a);
  expect(current.draft.status).toBe("choices_required");
  expect(current.draft.basisHash).not.toBe(before.draft.basisHash);
  const choices = current.draft.decisions.flatMap((d) =>
    d.state === "choice_required" ? d.allowedActions.map((action) => ({ key: d.key, action })) : [],
  );
  const body = { bundle: f.body, basisHash: current.draft.basisHash, choices };
  expect(await run(a, { ...body, basisHash: before.draft.basisHash })).toMatchObject({
    ok: false,
    status: 409,
    issues: [{ code: "decision_basis_changed" }],
  });
  expect(await run(b, body)).toMatchObject({ ok: false, status: 409 });
  expect(await run(c, body)).toMatchObject({ ok: false, status: 409 });
  expect(await run(a, body, "other-admin")).toMatchObject({ ok: false, status: 409 });
  const selected = await prepare(a, body);
  expect(selected.draft.status).toBe("resolution_required");
  expect(selected.draft.decisions.filter((d) => d.state === "selected")).toHaveLength(
    choices.length,
  );
  expect(selected.preview).toEqual(current.preview);
  expect(await prepare(a, { ...body, choices: [...choices].reverse() })).toEqual(selected);
  expect(await prepare(b)).toEqual(pb);
  expect(await prepare(c)).toEqual(pc);
  await f.disable();
  expect(await run(a, body)).toMatchObject({ ok: false, status: 409 });
  expect((await prepare(a)).draft.status).toBe("blocked");
  expect(await f.counts()).toEqual(counts);
  expect(await graphCounts()).toEqual(graph);
  expect(await f.facts()).toEqual(facts);
});
