import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import * as platform from "@/infrastructure/db/pool";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { resolutionFixture } from "../helpers/project-resolution";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
let a: string, b: string, c: string;
function guard() {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    u.pathname !== "/onir_ui05c1_test" ||
    process.env.ONIR_UI05C1_ALLOW_RESET !== "1"
  )
    throw Error("UI05-C1 requires explicitly authorized disposable local database");
}
// Startup role is the actual runtime role, not a simulation of RLS predicates.
function runtimePool() {
  return new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 1 });
}
beforeAll(async () => {
  guard();
  owner = await setupDb();
  a = await makeOrganization(owner, "Resolution A");
  b = await makeOrganization(owner, "Resolution B");
  c = await makeOrganization(owner, "Resolution C");
  runtime = runtimePool();
  const {
    rows: [r],
  } = await runtime.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
    row_security_active('public.organizations'::regclass) AS filtered,
    (SELECT tableowner=current_user FROM pg_tables WHERE schemaname='public' AND tablename='organizations') AS owner
    FROM pg_roles WHERE rolname=current_user`);
  expect(r).toEqual({
    role: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    filtered: true,
    owner: false,
  });
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

describe("UI05-C1 PostgreSQL réel", () => {
  it("actual tenant RLS reader cannot silently assign globally", async () => {
    const restricted = runtimePool();
    vi.spyOn(platform, "getPlatformPool").mockReturnValue(restricted);
    const before = await owner.query("SELECT count(*) FROM organization_visual_templates");
    await expect(
      pgVisualTemplateRepository(runtime).assignToAllOrganizations(
        "00000000-0000-0000-0000-000000000001",
      ),
    ).rejects.toThrow("unfiltered organizations reader");
    expect((await owner.query("SELECT count(*) FROM organization_visual_templates")).rows).toEqual(
      before.rows,
    );
  });
  it("actual native readers, repeatable read, tenant scope, no writes", async () => {
    const profile = rich.spec.dependencies.models[2];
    if (!profile) throw Error("profile fixture");
    const parsed = validateFicheCollecte({
      ...profile.definition,
      ownershipPolicy: "shared",
    });
    if (!parsed.ok) throw Error("model fixture invalid");
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const first = await repo.create(a, parsed.value, null);
    await repo.create(b, { ...parsed.value, label: "Autre modèle privé" }, null);
    const portable = JSON.parse(JSON.stringify(resolutionFixture()));
    // Do not rely on any template or provider in this test.
    portable.spec.dependencies.templates = [];
    portable.spec.project.channels.page.templateRef = null;
    portable.spec.project.channels.page.params = {};
    const {
      key,
      label,
      description,
      intent,
      fields,
      statuses,
      renderTemplate,
      instructions,
      retrieval,
    } = first;
    portable.spec.dependencies.models = [
      {
        ref: "profil",
        definition: {
          key,
          label,
          description,
          intent,
          fields,
          statuses,
          renderTemplate,
          instructions,
          ...(retrieval ? { retrieval } : {}),
        },
        ownershipPolicy: "shared",
        scope:
          first.scopeMode === "restricted"
            ? { mode: "restricted", links: ["self"] }
            : { mode: "global" },
        defaultScope:
          first.defaultScopeMode === "restricted"
            ? { mode: "restricted", links: ["self"] }
            : { mode: first.defaultScopeMode ?? "global" },
      },
    ];
    const before = await owner.query(
      "SELECT (SELECT count(*) FROM fiche_collectes) AS models,(SELECT count(*) FROM fiche_collecte_versions) AS versions,(SELECT count(*) FROM chat_links) AS projects,(SELECT count(*) FROM ai_usage_events) AS events",
    );
    const run = async (org: string) => {
      const out = await previewProjectResolution(
        {
          parse: parseProjectBundle,
          ownershipEnabled: true,
          snapshot: (id, read) =>
            withBundleReadSnapshot(runtime, id, async (db) => {
              expect((await db.query("SHOW transaction_read_only")).rows[0]).toEqual({
                transaction_read_only: "on",
              });
              expect((await db.query("SHOW transaction_isolation")).rows[0]).toEqual({
                transaction_isolation: "repeatable read",
              });
              expect(
                (await db.query("SELECT current_setting('app.organization_id',true) AS org"))
                  .rows[0],
              ).toEqual({ org: id });
              return read({
                catalogue: pgProjectTemplateCatalogReader(db),
                models: pgFicheCollecteRepository(db, { bypassCache: true }),
              });
            }),
        },
        { id: "fixture", role: "admin", organizationId: org, isSuperAdmin: false },
        JSON.stringify(portable),
      );
      if (!out.ok) throw Error(JSON.stringify(out.issues));
      return out.preview;
    };
    expect((await run(a)).models[0]?.decision).toBe("reuse_review");
    expect((await run(b)).models[0]?.decision).toBe("collision");
    expect((await run(c)).models[0]?.decision).toBe("create_candidate");
    expect(JSON.stringify(await run(c))).not.toContain(first.id);
    await expect(
      withBundleReadSnapshot(runtime, a, (db) =>
        db.query("UPDATE fiche_collectes SET label='forbidden' WHERE organization_id=$1", [a]),
      ),
    ).rejects.toMatchObject({ code: "25006" });
    expect(
      (
        await owner.query(
          "SELECT (SELECT count(*) FROM fiche_collectes) AS models,(SELECT count(*) FROM fiche_collecte_versions) AS versions,(SELECT count(*) FROM chat_links) AS projects,(SELECT count(*) FROM ai_usage_events) AS events",
        )
      ).rows,
    ).toEqual(before.rows);
  });
});
