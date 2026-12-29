import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import {
  inspectProjectStructure,
  resolveProjectStructure,
} from "@/application/use-cases/project-bundle/resolve-structure";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { makeStructureDbFixture } from "../helpers/project-structure-db";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c3b1_test" && process.env.ONIR_UI05C3B1_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b2_test" && process.env.ONIR_UI05C3B2_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3b3_test" && process.env.ONIR_UI05C3B3_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c3c_test" && process.env.ONIR_UI05C3C_ALLOW_RESET === "1")
    )
  )
    throw Error("Base locale jetable C3-B1 requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C3B1 A");
  b = await makeOrganization(owner, "C3B1 B");
  c = await makeOrganization(owner, "C3B1 C");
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

it("C3-B1 real metadata targets: native IDs, no ACL extension, no changes or usage", async () => {
  const f = await makeStructureDbFixture(owner, a, b, c);
  let snapshots = 0;
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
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
              /api_key_|base_url|webhook_endpoints|webhook_deliveries|organization_ai_budgets|organization_ai_allocations|ai_usage_events|\bFROM\s+fiches\b/i.test(
                s,
              ),
            ),
          ).toBe(false);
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
    resolveProjectStructure(deps, actor(org), JSON.stringify(body));
  const prepare = async (org: string, body: unknown) => {
    const r = await run(org, body);
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.structure.readyToProvision).toBe(false);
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
  const initialCounts = await f.counters(),
    facts = await f.facts();
  const free = await select(a);
  expect(snapshots).toBe(2);
  expect(free.result.structure.status).toBe("targets_identified");
  const internal = await inspectProjectStructure(deps, actor(a), JSON.stringify(free.body));
  if (!internal.ok) throw Error("internal");
  expect(internal.structuralTargets.map((x) => x.target)).toMatchObject([
    { kind: "template", templateId: f.template.id, versionId: f.version.id, operation: "reuse" },
    { kind: "model", id: f.model.id, version: f.model.version, operation: "reuse" },
    {
      kind: "model_version",
      rowId: f.history.id,
      modelId: f.model.id,
      version: f.history.version,
      operation: "reuse_definition",
    },
    { kind: "privacy", id: f.privacy.id, operation: "reuse" },
    { kind: "profile", modelRef: "profil", operation: "assign" },
  ]);
  const other = await prepare(b, { bundle: f.bundle, choices: [] });
  expect(other.structure.status).toBe("blocked");
  const absent = await select(c);
  expect(absent.result.structure.status).toBe("targets_identified");
  expect(absent.result.structure.items.map((i) => i.state)).toEqual([
    "installation_candidate",
    "creation_candidate",
    "creation_candidate",
    "creation_candidate",
    "profile_assignment_candidate",
  ]);
  expect(await run(c, free.body)).toMatchObject({ ok: false, status: 409 });
  expect(await f.counters()).toEqual(initialCounts);
  expect(await f.facts()).toEqual(facts);
  const link = await f.occupy();
  expect(await run(a, free.body)).toMatchObject({ ok: false, status: 409 });
  const occupied = await prepare(a, { bundle: f.bundle, choices: [] });
  expect(occupied.preview.access.profile.state).toBe("occupied");
  expect(occupied.structure.items.find((i) => i.subject.kind === "profile")?.state).toBe(
    "resolution_required",
  );
  const restricted = await f.restrict(link);
  const afterFixture = await f.facts(),
    afterCounts = await f.counters();
  const restrictedResult = await select(a, restricted);
  expect(
    restrictedResult.result.structure.items.find((i) => i.subject.kind === "model")?.code,
  ).toBe("model_existing_acl_decision_required");
  expect(
    restrictedResult.result.structure.items.find((i) => i.subject.kind === "model_version")?.code,
  ).toBe("model_version_parent_or_child_required");
  expect(JSON.stringify(restrictedResult.result)).not.toContain(link);
  expect(await prepare(b, { bundle: f.bundle, choices: [] })).toEqual(other);
  expect(await select(c)).toEqual(absent);
  expect(await f.counters()).toEqual(afterCounts);
  expect(await f.facts()).toEqual(afterFixture);
  expect(
    (
      await owner.query(
        "SELECT tokens_used::int FROM organization_ai_budgets WHERE organization_id=$1",
        [a],
      )
    ).rows[0],
  ).toEqual({ tokens_used: 73 });
});
