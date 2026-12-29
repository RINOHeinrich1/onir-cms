import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectOperational } from "@/application/use-cases/project-bundle/resolve-operational";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { projectPackageEvidenceReader } from "@/infrastructure/project-bundle/package-evidence";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { functionalChoices } from "../helpers/project-functional";
import { png } from "../helpers/project-operational-resolution";
import { makeB3DbFixture } from "../helpers/project-operational-resolution-db";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string, dir: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C3-B3 requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "B3 A");
  b = await makeOrganization(owner, "B3 B");
  c = await makeOrganization(owner, "B3 C");
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 1 });
  const {
    rows: [r],
  } = await runtime.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
    row_security_active('public.organizations'::regclass) AS filtered,
    row_security_active('public.fiches'::regclass) AS records_filtered,
    (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tableowner=current_user AND tablename IN ('organizations','fiches','chat_links','visual_templates')) AS owned
    FROM pg_roles WHERE rolname=current_user`);
  expect(r).toEqual({
    role: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    filtered: true,
    records_filtered: true,
    owned: 0,
  });
  dir = await mkdtemp(join(tmpdir(), "onir-ui05c3b3-"));
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  if (dir) await rm(dir, { recursive: true, force: true });
});

it("B3 real snapshot, physical template bytes, AI grants and unchanged budget/periods/resources", async () => {
  const f = await makeB3DbFixture(owner, a, b, c, dir);
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    chatViewsEnabled: true,
    snapshot: (org, read) =>
      withBundleReadSnapshot(runtime, org, async (db) => {
        const spy = vi.spyOn(db, "query");
        const r = await read({
          catalogue: pgProjectTemplateCatalogReader(db),
          models: pgFicheCollecteRepository(db, { bypassCache: true }),
          access: pgProjectAccessPreviewReader(db),
          bindings: pgProjectBindingPreviewReader(db),
          operational: pgProjectOperationalPreviewReader(db),
          packageEvidence: projectPackageEvidenceReader(
            pgVisualTemplateRepository(db),
            diskMediaStorage(dir),
          ),
        });
        const sql = spy.mock.calls.map((x) => String(x[0]));
        expect(sql.some((s) => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(s))).toBe(false);
        expect(
          sql.some((s) =>
            /api_key_|base_url|webhook_endpoints|webhook_deliveries|organization_ai_budgets|organization_ai_allocations|ai_usage_events/i.test(
              s,
            ),
          ),
        ).toBe(false);
        expect(
          sql
            .filter((s) => /\bFROM fiches\b/i.test(s))
            .every((s) => s.includes("sum((f.data->>'sizeBytes')::bigint)")),
        ).toBe(true);
        spy.mockRestore();
        return r;
      }),
  };
  const run = (org: string, body: unknown, bytes = true) =>
    resolveProjectOperational(
      deps,
      { id: "fixture", organizationId: org, role: "admin", isSuperAdmin: false },
      JSON.stringify(body),
      bytes ? new Map([["logo-png", png]]) : undefined,
    );
  const counts = await f.counts(),
    facts = await f.facts();
  const first = await run(a, { bundle: f.bundle, choices: [] });
  if (!first.ok) throw Error("unresolved fixture");
  const body = {
    bundle: f.bundle,
    basisHash: first.draft.basisHash,
    choices: functionalChoices(first.draft),
  };
  const good = await run(a, body);
  if (!good.ok) throw Error("failed selected fixture");
  expect(good.operational.status).toBe("candidates_checked");
  expect(good.operational.items.find((i) => i.subject.kind === "secret")?.state).toBe(
    "value_required_at_commit",
  );
  expect(good.operational.items.find((i) => i.subject.kind === "template")?.code).toBe(
    "template_local_package_verified",
  );
  const json = await run(a, body, false);
  expect(json.ok && json.operational.status).toBe("resolution_required");
  expect((await run(b, body)).ok).toBe(false);
  await f.corrupt();
  const broken = await run(a, body);
  expect(broken.ok && broken.operational.status).toBe("resolution_required");
  expect(broken.ok && broken.operational.operationalHash).not.toBe(
    good.operational.operationalHash,
  );
  await f.restore();
  expect(await run(a, body)).toEqual(good);
  const third = await run(c, { bundle: f.bundle, choices: [] });
  expect(third.ok && third.operational.status).toBe("blocked");
  for (const v of f.privateValues) expect(JSON.stringify(good)).not.toContain(v);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  await f.setPrivate();
  const foreign = await run(b, { bundle: f.bundle, choices: [] });
  expect(foreign.ok && foreign.preview.templates[0]?.availability).toBe("unresolved");
  for (const v of f.privateValues) expect(JSON.stringify(foreign)).not.toContain(v);
});
