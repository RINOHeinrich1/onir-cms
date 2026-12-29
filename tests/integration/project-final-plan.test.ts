import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { projectPackageEvidenceReader } from "@/infrastructure/project-bundle/package-evidence";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import {
  issueProjectPlanReceipt,
  verifyProjectPlanReceipt,
} from "@/infrastructure/project-bundle/plan-receipt";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { finalPlanSideEffects } from "../helpers/project-final-plan-db";
import { functionalChoices } from "../helpers/project-functional";
import { png } from "../helpers/project-operational-resolution";
import { makeB3DbFixture } from "../helpers/project-operational-resolution-db";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool, a: string, b: string, c: string, dir: string;
beforeAll(async () => {
  const u = new URL(testDatabaseUrl());
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    u.pathname !== "/onir_ui05c3c_test" ||
    process.env.ONIR_UI05C3C_ALLOW_RESET !== "1"
  )
    throw Error("Base locale jetable C3-C requise");
  owner = await setupDb();
  a = await makeOrganization(owner, "C3-C A");
  b = await makeOrganization(owner, "C3-C B");
  c = await makeOrganization(owner, "C3-C C");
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
  dir = await mkdtemp(join(tmpdir(), "onir-ui05c3c-"));
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  if (dir) await rm(dir, { recursive: true, force: true });
});

it("C3-C signed plan on real read-only RLS snapshots; no writes, quota or secret reads", async () => {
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
  const secret = randomBytes(32).toString("hex");
  const actor = (org: string) => ({
    id: "fixture",
    organizationId: org,
    role: "admin" as const,
    isSuperAdmin: false,
  });
  const sign = vi.fn(async (planHash: string) =>
    issueProjectPlanReceipt(secret, { actor: actor(a), sessionId: "fixture-a", planHash }),
  );
  const run = (org: string, body: unknown, bytes = true, session = "fixture-a") =>
    resolveProjectFinalPlan(
      deps,
      actor(org),
      session,
      JSON.stringify(body),
      bytes ? new Map([["logo-png", png]]) : undefined,
      sign,
    );
  const counts = await f.counts(),
    facts = await f.facts();
  const sideEffects = await finalPlanSideEffects(owner, dir);
  const first = await run(a, { bundle: f.bundle, choices: [] });
  if (!first.ok) throw Error("unresolved fixture");
  const body = {
    bundle: f.bundle,
    basisHash: first.draft.basisHash,
    choices: functionalChoices(first.draft),
  };
  const review = await run(a, body);
  if (!review.ok || review.plan.status !== "confirmation_required") throw Error("expected review");
  expect(review.plan.readyToProvision).toBe(false);
  expect(review.plan.requiredSecretRefs.length).toBeGreaterThan(0);
  expect(sign).not.toHaveBeenCalled();
  const request = { ...body, confirmPlanHash: review.plan.planHash };
  const confirmed = await run(a, request);
  if (!confirmed.ok || confirmed.plan.status !== "confirmed_requires_secrets")
    throw Error("expected conditional receipt");
  expect(confirmed.plan.readyToProvision).toBe(false);
  const context = { actor: actor(a), sessionId: "fixture-a", planHash: review.plan.planHash };
  expect(verifyProjectPlanReceipt(secret, context, confirmed.plan.confirmation)).toBe(true);
  expect(
    verifyProjectPlanReceipt(
      secret,
      { ...context, sessionId: "foreign" },
      confirmed.plan.confirmation,
    ),
  ).toBe(false);
  expect(
    verifyProjectPlanReceipt(
      secret,
      context,
      confirmed.plan.confirmation,
      Date.parse(confirmed.plan.confirmation.expiresAt),
    ),
  ).toBe(false);
  expect((await run(a, request, false)).ok).toBe(false);
  expect((await run(b, request)).ok).toBe(false);
  expect((await run(a, request, true, "different-session")).ok).toBe(false);
  await f.corrupt();
  expect((await run(a, request)).ok).toBe(false);
  await f.restore();
  expect(await run(a, body)).toEqual(review);
  expect(sign).toHaveBeenCalledTimes(1);
  const third = await run(c, { bundle: f.bundle, choices: [] });
  expect(third.ok && third.plan.status).toBe("blocked");
  for (const v of f.privateValues) expect(JSON.stringify(confirmed).includes(v)).toBe(false);
  expect(await f.counts()).toEqual(counts);
  expect(await f.facts()).toEqual(facts);
  expect(
    JSON.stringify(await finalPlanSideEffects(owner, dir)) === JSON.stringify(sideEffects),
  ).toBe(true);
  await f.setPrivate();
  const foreign = await run(b, { bundle: f.bundle, choices: [] });
  expect(foreign.ok && foreign.plan.status).not.toBe("confirmation_required");
  for (const v of f.privateValues) expect(JSON.stringify(foreign).includes(v)).toBe(false);
});
