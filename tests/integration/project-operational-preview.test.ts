import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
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
      (u.pathname === "/onir_ui05c2d_test" && process.env.ONIR_UI05C2D_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3a_test" && process.env.ONIR_UI05C3A_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b1_test" && process.env.ONIR_UI05C3B1_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b2_test" && process.env.ONIR_UI05C3B2_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C2-D requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C2D A");
  b = await makeOrganization(owner, "C2D B");
  c = await makeOrganization(owner, "C2D C");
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

it("real tenant grants, capacity, storage minimum and expired IA periods remain read only", async () => {
  const f = await makeOperationalDbFixture(owner, a, b, c);
  const run = async (org: string) => {
    const result = await previewProjectResolution(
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
            const ficheReads = sql.filter((s) => /\bFROM fiches\b/i.test(s));
            expect(ficheReads).toHaveLength(1);
            expect(ficheReads[0]).toContain("sum((f.data->>'sizeBytes')::bigint)");
            query.mockRestore();
            return resolved;
          }),
      },
      { id: "fixture", organizationId: org, role: "admin", isSuperAdmin: false },
      JSON.stringify(f.body),
    );
    if (!result.ok) throw Error(JSON.stringify(result.issues));
    expect(result.preview.readyToProvision).toBe(false);
    expect(result.preview).not.toHaveProperty("planHash");
    for (const value of f.privateValues)
      expect(JSON.stringify(result.preview)).not.toContain(value);
    return result.preview;
  };
  const counts = await f.counts(),
    facts = await f.facts();
  const pa = await run(a),
    pb = await run(b),
    pc = await run(c);
  expect(pa.operational.ai.state).toBe("blocked");
  expect(pa.operational.ai.response).toEqual({ source: "usage_cluster", state: "review" });
  expect(pa.operational.ai.assistant).toEqual({ source: "usage_cluster", state: "review" });
  expect(pb.operational.ai.state).toBe("exact_review");
  expect(pb.operational.ai.response).toEqual({ source: "usage_model", state: "review" });
  expect(pc.operational.ai.state).toBe("blocked");
  expect(pc.operational.ai.response.source).toBe("unconfigured");
  expect(pa.operational.storage.state).toBe("minimum_review");
  expect(pb.operational.storage.state).toBe("blocked");
  expect(pc.operational.capacity).toBe("blocked");
  expect(pa.operational.webhooks[0]?.activation).toBe("disabled_only");
  expect(pa.operational.secrets[0]?.state).toBe("value_required");
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.grant();
  const afterGrant = await run(a);
  expect(afterGrant.operational.ai.state).toBe("exact_review");
  expect(afterGrant.previewHash).not.toBe(pa.previewHash);
  expect(await run(b)).toEqual(pb);
  expect(await run(c)).toEqual(pc);
  await f.disable();
  const afterDisable = await run(a);
  expect(afterDisable.operational.ai.state).toBe("blocked");
  expect(afterDisable.operational.ai.response.state).toBe("unavailable");
  expect((await run(b)).operational.ai.state).toBe("blocked");
  expect(await run(c)).toEqual(pc);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
});
