import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { searchV2PilotEnabled } from "@/application/use-cases/chat/search-v2-turn";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { makeSourceDbFixture } from "../helpers/project-source-db";
import { projectSourceFixture } from "../helpers/project-sources";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c2b_test" && process.env.ONIR_UI05C2B_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c2c_test" && process.env.ONIR_UI05C2C_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c2d_test" && process.env.ONIR_UI05C2D_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3a_test" && process.env.ONIR_UI05C3A_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b1_test" && process.env.ONIR_UI05C3B1_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b2_test" && process.env.ONIR_UI05C3B2_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C2-B requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C2B A");
  b = await makeOrganization(owner, "C2B B");
  c = await makeOrganization(owner, "C2B C");
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 1 });
  const {
    rows: [r],
  } = await runtime.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
    row_security_active('public.fiche_collectes'::regclass) AS filtered,
    row_security_active('public.fiches'::regclass) AS records_filtered,
    (SELECT tableowner=current_user FROM pg_tables WHERE schemaname='public' AND tablename='fiche_collectes') AS owner
    FROM pg_roles WHERE rolname=current_user`);
  expect(r).toEqual({
    role: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    filtered: true,
    records_filtered: true,
    owner: false,
  });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

it("real RLS metadata snapshot, no record lookup even with a real foreign UUID, ACL and pilot re-evaluated", async () => {
  const f = await makeSourceDbFixture(owner, a, b);
  const body = projectSourceFixture(f.modelA, f.foreignRow);
  const run = async (org: string) => {
    const result = await previewProjectResolution(
      {
        parse: parseProjectBundle,
        ownershipEnabled: true,
        searchPilotEnabled: (id) => searchV2PilotEnabled(id, "1", a),
        snapshot: (id, read) =>
          withBundleReadSnapshot(runtime, id, async (db) => {
            const query = vi.spyOn(db, "query");
            const resolved = await read({
              catalogue: pgProjectTemplateCatalogReader(db),
              models: pgFicheCollecteRepository(db, { bypassCache: true }),
              access: pgProjectAccessPreviewReader(db),
            });
            // Spy observes actual SELECT statements; no simulated DB or returned data.
            expect(query.mock.calls.length).toBeGreaterThan(0);
            const statements = query.mock.calls.map((args) => String(args[0]));
            expect(statements.some((sql) => /\bFROM\s+fiche_collectes\b/i.test(sql))).toBe(true);
            expect(
              statements.some((sql) => /\b(?:FROM|JOIN)\s+(?:public\.)?fiches\b/i.test(sql)),
            ).toBe(false);
            expect(statements.some((sql) => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(sql))).toBe(false);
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
  const before = await f.counters(),
    facts = await f.nativeFacts();
  const pa = await run(a),
    pb = await run(b),
    pc = await run(c);
  expect(pa.models[0]?.policy.access).toBe("reuse_acl_review");
  expect(pa.sources.models[0]).toMatchObject({
    state: "review",
    mode: "selected",
    recordRefs: [f.foreignRow],
  });
  expect(pa.sources.records[0]?.state).toBe("mapping_required");
  expect(pb.sources.models[0]?.state).toBe("blocked");
  expect(pb.diagnostics.map((d) => d.code)).toContain(
    "source_advanced_retrieval_pilot_unavailable",
  );
  expect(pc.models[0]?.decision).toBe("create_candidate");
  for (const p of [pa, pb, pc]) {
    expect(JSON.stringify(p)).not.toContain("PRIVATE_TENANT_B_C2B");
    for (const id of [f.modelA.id, f.modelB.id, f.linkA, f.linkA2, f.linkB])
      expect(JSON.stringify(p)).not.toContain(id);
    expect(p.sources.records[0]?.state).toBe("mapping_required");
  }
  expect(await f.counters()).toEqual(before);
  expect(await f.nativeFacts()).toEqual(facts);
  await f.changeAcl();
  const afterFixture = await f.nativeFacts();
  expect((await run(a)).previewHash).not.toBe(pa.previewHash);
  expect(await run(b)).toEqual(pb);
  expect(await f.counters()).toEqual(before);
  expect(await f.nativeFacts()).toEqual(afterFixture);
});
