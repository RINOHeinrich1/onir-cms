import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import * as platform from "@/infrastructure/db/pool";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { projectAccessFixture } from "../helpers/project-access";
import { resolutionFixture } from "../helpers/project-resolution";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
let a: string, b: string, c: string;
function guard() {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !(
      (u.pathname === "/onir_ui05c1_test" && process.env.ONIR_UI05C1_ALLOW_RESET === "1") ||
      (u.pathname === "/onir_ui05c2a_test" && process.env.ONIR_UI05C2A_ALLOW_RESET === "1") ||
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
    throw Error("UI05-C1/C2-A/C2-B requires explicitly authorized disposable local database");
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
                access: pgProjectAccessPreviewReader(db),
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

describe("UI05-C2-A PostgreSQL — native profile and privacy", () => {
  it("observes exclusive profiles and tenant privacy without resetting expired quota periods", async () => {
    const source = rich.spec.dependencies.models[2];
    if (!source) throw Error("profile fixture");
    const validated = validateFicheCollecte({
      ...source.definition,
      key: "profil-c2a",
      ownershipPolicy: "shared",
    });
    if (!validated.ok) throw Error("profile invalid");
    const repo = pgFicheCollecteRepository(owner, { bypassCache: true });
    const first = await repo.create(a, validated.value, null);
    const second = await repo.create(b, validated.value, null);
    const policy = {
      titre: "Consentement C2A",
      texte: "Consentement de test",
      lien: "https://example.invalid/privacy",
      actif: true,
    };
    const policies = pgConfidentialiteRepository(owner);
    const pa = await policies.create(a, { ...policy, createdBy: null });
    await policies.create(b, { ...policy, texte: "PRIVATE_TENANT_B", createdBy: null });
    const body = projectAccessFixture(first, policy);
    const run = async (org: string) => {
      const result = await previewProjectResolution(
        {
          parse: parseProjectBundle,
          ownershipEnabled: true,
          snapshot: (id, read) =>
            withBundleReadSnapshot(runtime, id, (db) =>
              read({
                catalogue: pgProjectTemplateCatalogReader(db),
                models: pgFicheCollecteRepository(db, { bypassCache: true }),
                access: pgProjectAccessPreviewReader(db),
              }),
            ),
        },
        { id: "fixture", organizationId: org, role: "admin", isSuperAdmin: false },
        JSON.stringify(body),
      );
      if (!result.ok) throw Error(JSON.stringify(result.issues));
      expect(result.preview.readyToProvision).toBe(false);
      return result.preview;
    };
    const counters = async () =>
      (
        await owner.query(`SELECT
      (SELECT count(*) FROM chat_links) AS links,
      (SELECT count(*) FROM fiche_collectes) AS models,
      (SELECT count(*) FROM confidentialites) AS privacy,
      (SELECT count(*) FROM app_users) AS accounts,
      (SELECT count(*) FROM ai_usage_events) AS events,
      (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_budgets) AS budgets,
      (SELECT coalesce(sum(tokens_used),0) FROM organization_ai_allocations) AS allocations`)
      ).rows[0];
    const initial = await counters();
    const free = await run(a);
    expect(free.access.profile.state).toBe("reuse_review");
    expect(free.access.privacy).toEqual([{ ref: "consent", state: "reuse_review" }]);
    const otherBefore = await run(b);
    expect(otherBefore.access.profile.state).toBe("reuse_review");
    expect(otherBefore.access.privacy[0]?.state).toBe("collision");
    expect(JSON.stringify(otherBefore)).not.toContain("PRIVATE_TENANT_B");
    const missing = await run(c);
    expect(missing.access.profile.state).toBe("create_candidate");
    expect(missing.access.privacy[0]?.state).toBe("create_candidate");
    expect(await counters()).toEqual(initial);
    const {
      rows: [link],
    } = await owner.query<{ id: string }>(
      `INSERT INTO chat_links
      (organization_id,token_hash,type,label,actif,profile_model_id,registration_requires_approval,registration_two_factor_required,
      max_tokens,token_reset_mode,token_reset_days,tokens_used,token_period_started_at)
      VALUES ($1,'c2a-profile-fixture','standard','C2A',false,$2,true,true,100,'duration',1,73,now()-interval '3 days') RETURNING id`,
      [a, first.id],
    );
    if (!link) throw Error("link fixture");
    const quota = async () =>
      (
        await owner.query(
          "SELECT tokens_used::int,token_period_started_at,profile_model_id,registration_requires_approval,registration_two_factor_required FROM chat_links WHERE id=$1",
          [link.id],
        )
      ).rows[0];
    const before = await counters(),
      beforeQuota = await quota();
    expect(beforeQuota).toMatchObject({
      tokens_used: 73,
      profile_model_id: first.id,
      registration_requires_approval: true,
      registration_two_factor_required: true,
    });
    const occupied = await run(a);
    expect(occupied.access.profile).toEqual({ ref: "profil", state: "occupied" });
    expect(occupied.previewHash).not.toBe(free.previewHash);
    expect(JSON.stringify(occupied)).not.toContain(first.id);
    expect(JSON.stringify(occupied)).not.toContain(link.id);
    expect(await run(b)).toEqual(otherBefore);
    expect(
      await withBundleReadSnapshot(runtime, b, (db) =>
        pgProjectAccessPreviewReader(db).isProfileModelAssigned(b, first.id),
      ),
    ).toBe(false);
    expect(
      await withBundleReadSnapshot(runtime, b, (db) =>
        pgProjectAccessPreviewReader(db).isProfileModelAssigned(b, second.id),
      ),
    ).toBe(false);
    expect(await counters()).toEqual(before);
    expect(await quota()).toEqual(beforeQuota);
    // Changed privacy facts invalidate the observation, not the existing policy.
    await owner.query("UPDATE confidentialites SET actif=false,updated_at=now() WHERE id=$1", [
      pa.id,
    ]);
    const changed = await run(a);
    expect(changed.access.privacy[0]?.state).toBe("collision");
    expect(changed.previewHash).not.toBe(occupied.previewHash);
    expect(await counters()).toEqual(before);
    expect(await quota()).toEqual(beforeQuota);
  });
});
