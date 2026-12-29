import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { makeViewDbFixture } from "../helpers/project-view-db";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c2c_test" && process.env.ONIR_UI05C2C_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c2d_test" && process.env.ONIR_UI05C2D_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3a_test" && process.env.ONIR_UI05C3A_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b1_test" && process.env.ONIR_UI05C3B1_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b2_test" && process.env.ONIR_UI05C3B2_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C2-C requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C2C A");
  b = await makeOrganization(owner, "C2C B");
  c = await makeOrganization(owner, "C2C C");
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

it("real RLS defaults, no SQL execution or foreign attachment lookup, snapshot fingerprint changes only in A", async () => {
  const f = await makeViewDbFixture(owner, a, b);
  const run = async (org: string, body = f.body) => {
    const result = await previewProjectResolution(
      {
        parse: parseProjectBundle,
        ownershipEnabled: true,
        chatViewsEnabled: true,
        snapshot: (id, read) =>
          withBundleReadSnapshot(runtime, id, async (db) => {
            const query = vi.spyOn(db, "query");
            const resolved = await read({
              catalogue: pgProjectTemplateCatalogReader(db),
              models: pgFicheCollecteRepository(db, { bypassCache: true }),
              access: pgProjectAccessPreviewReader(db),
              bindings: pgProjectBindingPreviewReader(db),
            });
            const sql = query.mock.calls.map((args) => String(args[0]));
            expect(sql.some((s) => /\bFROM\s+template_fiche_data_bindings\b/i.test(s))).toBe(true);
            expect(sql.some((s) => /\bFROM\s+template_business_view_bindings\b/i.test(s))).toBe(
              true,
            );
            expect(
              sql.some((s) =>
                /\b(?:FROM|JOIN)\s+(?:public\.)?(?:fiches|business_views|business_view_attachments|business_view_executions|business_view_parameter_contracts)\b/i.test(
                  s,
                ),
              ),
            ).toBe(false);
            expect(sql.some((s) => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(s))).toBe(false);
            expect(
              query.mock.calls.some((args) =>
                JSON.stringify(args[1] ?? []).includes(f.externalRef),
              ),
            ).toBe(false);
            query.mockRestore();
            return resolved;
          }),
      },
      { id: "fixture", organizationId: org, role: "admin", isSuperAdmin: false },
      JSON.stringify(body),
    );
    if (!result.ok) throw Error(JSON.stringify(result.issues));
    expect(result.preview.readyToProvision).toBe(false);
    expect(result.preview).not.toHaveProperty("planHash");
    return result.preview;
  };
  const counts = await f.counts(),
    facts = await f.facts();
  const pa = await run(a),
    pb = await run(b),
    pc = await run(c),
    external = await run(a, f.external);
  expect(pa.viewGraph.views[0]?.state).toBe("compiled_review");
  expect(pa.viewGraph.bindings.map((x) => [x.contractKey, x.state])).toEqual([
    ["sales", "unbound_review"],
    ["products", "mask_default_review"],
  ]);
  expect(pb.viewGraph.bindings.map((x) => [x.contractKey, x.state])).toEqual([
    ["sales", "blocked"],
    ["products", "unbound_review"],
  ]);
  expect(pc.viewGraph.bindings.map((x) => x.state)).toEqual(["unbound_review", "unbound_review"]);
  expect(external.viewGraph.attachments[0]).toEqual({
    ref: f.externalRef,
    kind: "external",
    state: "mapping_required",
  });
  expect(external.viewGraph.bindings[0]?.state).toBe("mapping_required");
  for (const p of [pa, pb, pc]) {
    expect(JSON.stringify(p)).not.toContain("PRIVATE_B_VIEW_C2C");
    for (const id of f.privateIds) expect(JSON.stringify(p)).not.toContain(id);
  }
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.changeDefault();
  const changed = await f.facts();
  expect((await run(a)).previewHash).not.toBe(pa.previewHash);
  expect(await run(b)).toEqual(pb);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(changed);
});
