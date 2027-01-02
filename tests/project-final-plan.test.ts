import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { ProjectAiObservation } from "@/application/ports/project-operational-preview-reader";
import type { Session } from "@/application/ports/session-repository";
import { emptyLegacySources } from "@/application/use-cases/project-bundle/empty-legacy-sources";
import { finalPlanCoverage } from "@/application/use-cases/project-bundle/final-plan-coverage";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import {
  inspectProjectOperational,
  resolveProjectOperational,
} from "@/application/use-cases/project-bundle/resolve-operational";
import {
  creationReview,
  reviewedChoices,
} from "@/application/use-cases/project-creation/creation-review";
import {
  getProjectCreation,
  type ProjectCreationOrchestratorDependencies,
  resolveProjectCreation,
} from "@/application/use-cases/project-creation/project-creation-orchestrator";
import {
  issuePreviewReceipt,
  PREVIEW_TTL_MS,
  verifyPreviewReceipt,
} from "@/infrastructure/chatbot-bundle/preview-receipt";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import {
  issueProjectPlanReceipt,
  verifyProjectPlanReceipt,
} from "@/infrastructure/project-bundle/plan-receipt";
import {
  readFinalProjectArchive,
  readProjectArchive,
} from "@/infrastructure/project-bundle/project-archive";
import {
  functionalChoices,
  functionalContracts,
  functionalFixture,
  functionalModel,
} from "./helpers/project-functional";
import {
  archiveOf,
  b3Fixture,
  packageFixture,
  png,
  withPackage,
} from "./helpers/project-operational-resolution";
import { importedRow } from "./helpers/project-template-catalog";

const actor: Actor = { id: "admin-a", organizationId: "org-a", role: "admin", isSuperAdmin: false };
const pack = packageFixture("catalog-test");
const defaultAi: ProjectAiObservation = {
  exact: "one",
  response: { source: "unconfigured", state: "mapping_required" },
  assistant: { source: "unconfigured", state: "mapping_required" },
  fingerprint: "PRIVATE_ROUTE_B3",
  directTarget: { providerId: "PRIVATE_PROVIDER_B3", model: "deepseek-flash" },
};
function setup(rich = false) {
  const model = functionalModel();
  const row = rich ? importedRow("catalog-test", {}, functionalContracts()) : pack.row;
  let evidence: typeof pack.evidence | null = {
    ...pack.evidence,
    manifestSha256: row.manifestSha256,
  };
  let ai = defaultAi;
  let storage = { max: "10000", used: "3" };
  let snapshots = 0;
  let assigned = true;
  let visible = true;
  const reader = vi.fn(async () => evidence);
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    chatViewsEnabled: true,
    snapshot: async (_org, read) => {
      snapshots++;
      return read({
        catalogue: {
          listVisibleVersions: async () => (visible ? [{ ...row, assigned }] : []),
          listKnownRevisions: async () => [],
        },
        models: {
          findByKey: async (_org, key) => (rich && key === model.key ? model : null),
          listVersions: async () =>
            rich
              ? [{ ...model, id: "PRIVATE_HISTORY_ROW", ficheCollecteId: model.id, version: 1 }]
              : [],
        },
        access: {
          privacy: { findByTitre: async () => null },
          isProfileModelAssigned: async () => false,
        },
        bindings: { listDefaults: async () => [] },
        operational: {
          capacity: async () => ({ maxChatbots: 10, chatbotsCount: 0 }),
          checkStorageMinimum: async () => {},
          observeAi: async () => ai,
          storageUsage: async () => storage,
        },
        packageEvidence: reader,
      });
    },
  };
  const run = async (body: unknown, bytes?: ReadonlyMap<string, Buffer>, who = actor) =>
    resolveProjectOperational(deps, who, JSON.stringify(body), bytes);
  const select = async (bundle = b3Fixture(), bytes?: ReadonlyMap<string, Buffer>) => {
    const first = await run({ bundle, choices: [] }, bytes);
    if (!first.ok) throw Error(JSON.stringify(first));
    const body = {
      bundle,
      choices: functionalChoices(first.draft),
      basisHash: first.draft.basisHash,
    };
    const r = await run(body, bytes);
    if (!r.ok) throw Error(JSON.stringify(r));
    return { body, r };
  };
  return {
    deps,
    run,
    select,
    reader,
    snapshots: () => snapshots,
    evidence: (v: typeof evidence) => {
      evidence = v;
    },
    ai: (v: ProjectAiObservation) => {
      ai = v;
    },
    storage: (v: typeof storage) => {
      storage = v;
    },
    assigned: (v: boolean) => {
      assigned = v;
    },
    visible: (v: boolean) => {
      visible = v;
    },
  };
}
const supplied = new Map([["logo-png", png]]);
const secret = "local unit test signing key";
const now = Date.parse("2026-01-01T12:00:00Z");
const sessionId = "unit-session-a";
const context = (planHash: string, who = actor, sid = sessionId) => ({
  actor: who,
  sessionId: sid,
  planHash,
});
function final(f = setup()) {
  const sign = vi.fn(async (hash: string) => issueProjectPlanReceipt(secret, context(hash), now));
  const run = (
    body: unknown,
    bytes: ReadonlyMap<string, Buffer> | undefined = supplied,
    who = actor,
    sid = sessionId,
  ) => resolveProjectFinalPlan(f.deps, who, sid, JSON.stringify(body), bytes, sign);
  async function select(bundle = b3Fixture(), bytes = supplied) {
    const { body } = await f.select(bundle, bytes);
    const r = await run(body, bytes);
    if (!r.ok || r.plan.status !== "confirmation_required")
      throw Error(`Expected complete review: ${JSON.stringify(r.ok ? r.plan : r, null, 2)}`);
    return { body, plan: r.plan };
  }
  return { f, sign, run, select };
}

describe("C3-C server confirmation", () => {
  it("rebuilds review, then signs exactly the confirmed inactive plan; no private data", async () => {
    const h = final();
    const b = b3Fixture();
    b.spec.project.activationRequested = true;
    const { body, plan } = await h.select(b);
    expect(plan.readyToProvision).toBe(false);
    expect(plan).not.toHaveProperty("confirmation");
    expect(plan.activation).toEqual({
      requested: true,
      project: "inactive_only",
      webhooks: "disabled_only",
    });
    expect(plan.operations.map((o) => o.action)).toEqual([
      "create_project_inactive",
      "preserve_access_policy",
      "reuse_template",
      "preserve_legacy_sources",
      "import_verified_asset",
      "assign_preferred_model",
      "recheck_project_capacity",
      "recheck_storage_capacity",
      "materialize_configuration",
    ]);
    expect(h.sign).not.toHaveBeenCalled();
    const snapshots = h.f.snapshots();
    const r = await h.run({
      ...body,
      choices: [...body.choices].reverse(),
      confirmPlanHash: plan.planHash,
    });
    expect(h.f.snapshots()).toBe(snapshots + 1);
    expect(h.sign).toHaveBeenCalledExactlyOnceWith(plan.planHash);
    if (!r.ok || r.plan.status !== "ready") throw Error("not ready");
    expect(r.plan).toMatchObject({ ...plan, status: "ready", readyToProvision: true });
    expect(verifyProjectPlanReceipt(secret, context(plan.planHash), r.plan.confirmation, now)).toBe(
      true,
    );
    expect(JSON.stringify(r)).not.toMatch(
      /PRIVATE_|unit-session-a|structuralTargets|verifiedAssets|example.invalid/,
    );
    expect(Object.keys(r).sort()).toEqual(["draft", "ok", "plan"]);
  });

  it("signs a separate conditional plan for slots, preserving policies and disabled webhooks", async () => {
    const h = final();
    const b = b3Fixture("catalog-test", true);
    b.spec.project.channels.page.identificationMode = "registered";
    Object.assign(b.spec.project.registration, {
      approvalRequired: true,
      twoFactorRequired: true,
      profileModelRef: b.spec.dependencies.models[0].ref,
    });
    const { body, plan } = await h.select(b);
    expect(plan.registration).toEqual(b.spec.project.registration);
    expect(plan.requiredSecretRefs).toEqual(
      b.spec.dependencies.secrets.map((s: { ref: string }) => s.ref),
    );
    expect(plan.operations.map((o) => o.action)).toContain("create_webhook_disabled");
    expect(plan.operations.map((o) => o.action)).toContain("defer_secret_value");
    const r = await h.run({ ...body, confirmPlanHash: plan.planHash });
    if (!r.ok || r.plan.status !== "confirmed_requires_secrets")
      throw Error("expected deferred receipt");
    expect(r.plan.readyToProvision).toBe(false);
    expect(verifyProjectPlanReceipt(secret, context(plan.planHash), r.plan.confirmation, now)).toBe(
      true,
    );
    expect(JSON.stringify(r)).not.toMatch(/PRIVATE_|example.invalid\/reservations/);
  });

  it("covers the rich native model/version, record, view, attachment and two bindings", async () => {
    const h = final(setup(true));
    const b = JSON.parse(JSON.stringify(functionalFixture()));
    b.spec.project.ai = {
      mode: "preferred",
      preset: "deepseek",
      model: "deepseek-flash",
      required: true,
    };
    const { plan } = await h.select(b, new Map());
    const actions = plan.operations.map((o) => o.action);
    for (const action of [
      "reuse_model",
      "reuse_model_version",
      "create_record",
      "expose_declared_source",
      "create_view",
      "create_attachment",
      "publish_binding",
    ])
      expect(actions).toContain(action);
    expect(plan.operations.filter((o) => o.action === "publish_binding")).toHaveLength(2);
    expect(JSON.stringify(plan)).not.toMatch(/PRIVATE_|00000000-0000-4000-8000-000000000042/);
  });
  it("does not sign partial choices, JSON without bytes or an arbitrary hash", async () => {
    const h = final();
    const bundle = b3Fixture();
    const first = await h.run({ bundle, choices: [] });
    expect(first.ok && first.plan.status).toBe("choices_required");
    expect(JSON.stringify(first)).not.toMatch(/planHash|confirmation"|proof"|expiresAt"/);
    const { body, plan } = await h.select(bundle);
    const missing = await h.run(body, new Map());
    expect(missing.ok && missing.plan.status).toBe("resolution_required");
    expect(missing.ok && missing.plan).not.toHaveProperty("planHash");
    for (const r of [
      await h.run({ ...body, confirmPlanHash: plan.planHash }, new Map()),
      await h.run({ ...body, confirmPlanHash: `sha256:${"a".repeat(64)}` }),
      await h.run({ ...body, choices: [], confirmPlanHash: plan.planHash }),
    ])
      expect(!r.ok && r.status).toBe(409);
    expect(h.sign).not.toHaveBeenCalled();
  });

  it("does not carry confirmation over to a different session, actor, role or tenant", async () => {
    const h = final();
    const { body, plan } = await h.select();
    const request = { ...body, confirmPlanHash: plan.planHash };
    expect((await h.run(request, supplied, actor, "other-session")).ok).toBe(false);
    for (const who of [
      { ...actor, id: "other" },
      { ...actor, organizationId: "org-b" },
      { ...actor, role: "marketeur" as const },
    ])
      expect((await h.run(request, supplied, who)).ok).toBe(false);
    expect(h.sign).not.toHaveBeenCalled();
  });

  it("invalidates confirmation when local bytes, grants, assignment, or storage change", async () => {
    const mutate = [
      (f: ReturnType<typeof setup>) => f.evidence(null),
      (f: ReturnType<typeof setup>) =>
        f.ai({
          exact: "none",
          response: defaultAi.response,
          assistant: defaultAi.assistant,
          fingerprint: "changed-grant",
        }),
      (f: ReturnType<typeof setup>) => f.assigned(false),
      (f: ReturnType<typeof setup>) => f.storage({ max: "10000", used: "4" }),
    ];
    for (const change of mutate) {
      const h = final();
      const { body, plan } = await h.select();
      change(h.f);
      const r = await h.run({ ...body, confirmPlanHash: plan.planHash });
      expect(!r.ok && r.status).toBe(409);
      expect(h.sign).not.toHaveBeenCalled();
    }
  });

  it("checks explicitly known template install only, and blocks an unknown package", async () => {
    const h = final();
    h.f.assigned(false);
    const { plan } = await h.select();
    expect(plan.operations.map((o) => o.action)).toContain("install_template");
    h.f.visible(false);
    const b = b3Fixture();
    withPackage(b, pack.bytes);
    const unknown = await h.run(
      { bundle: b, choices: [] },
      new Map([...supplied, ["package-file", pack.bytes]]),
    );
    expect(unknown.ok && unknown.plan.status).not.toBe("confirmation_required");
    expect(h.sign).not.toHaveBeenCalled();
  });

  it("checks explainable incomplete reports through asset coverage, but refuses warnings, omissions and unexplained loss", async () => {
    const h = final();
    const b = b3Fixture();
    b.spec.exportReport = {
      complete: false,
      warnings: [],
      omissions: [],
      options: {
        includeRecords: false,
        includeAssets: true,
        includeRecordAssets: false,
        includeTemplatePackages: false,
        includeAiPreference: true,
        includeWebhooks: false,
      },
    };
    const { plan } = await h.select(b);
    expect(plan.operations.some((o) => o.action === "import_verified_asset")).toBe(true);
    for (const field of ["warnings", "omissions"]) {
      const bad = structuredClone(b);
      bad.spec.exportReport[field] = [
        { code: "loss", path: "/records/0", message: "PRIVATE_REPORT_TEXT" },
      ];
      const { body } = await h.f.select(bad, supplied);
      const r = await h.run(body);
      expect(r.ok && r.plan).toMatchObject({
        status: "resolution_required",
        issues: [{ code: "project_final_export_report_review_required" }],
      });
      expect(JSON.stringify(r)).not.toContain("PRIVATE_REPORT_TEXT");
    }
    const empty = structuredClone(b);
    empty.spec.dependencies.assets = [];
    empty.spec.project.channels.page.params = { title: "Bienvenue" };
    const { body } = await h.f.select(empty, new Map());
    const r = await h.run(body, new Map());
    expect(r.ok && r.plan).toMatchObject({
      status: "resolution_required",
      issues: [{ code: "project_final_export_report_review_required" }],
    });
    expect(h.sign).not.toHaveBeenCalled();
  });

  it("refuses if an otherwise checked stage omits or changes a decision, private target, or verified asset", async () => {
    const h = final();
    const { body } = await h.select();
    const r = await inspectProjectOperational(h.f.deps, actor, JSON.stringify(body), supplied);
    if (!r.ok) throw Error("fixture");
    expect(finalPlanCoverage(r)).not.toBeNull();
    expect(
      finalPlanCoverage({ ...r, draft: { ...r.draft, decisions: r.draft.decisions.slice(1) } }),
    ).toBeNull();
    expect(finalPlanCoverage({ ...r, structuralTargets: [] })).toBeNull();
    expect(finalPlanCoverage({ ...r, verifiedAssets: [] })).toBeNull();
    expect(
      finalPlanCoverage({
        ...r,
        functional: { ...r.functional, items: r.functional.items.slice(1) },
      }),
    ).toBeNull();
    const duplicate = r.operational.items[0];
    if (!duplicate) throw Error("missing operational evidence");
    expect(
      finalPlanCoverage({
        ...r,
        operational: { ...r.operational, items: [...r.operational.items, duplicate] },
      }),
    ).toBeNull();
    expect(
      finalPlanCoverage({
        ...r,
        draft: {
          ...r.draft,
          decisions: r.draft.decisions.map((d) =>
            d.subject.kind === "access"
              ? ({ ...d, action: "create_project_inactive" } as typeof d)
              : d,
          ),
        },
      }),
    ).toBeNull();
  });

  it.each([
    "planHash",
    "proof",
    "confirmation",
    "expiresAt",
    "targetId",
    "organizationId",
    "secretValues",
    "operationalHash",
  ])("rejects injection %s", async (k) => {
    const h = final();
    const r = await h.run({ bundle: b3Fixture(), choices: [], [k]: "bad" });
    expect(!r.ok && r.status).toBe(400);
    expect(h.sign).not.toHaveBeenCalled();
  });
  it("final ZIP accepts only the new comparison hash; B3 remains strict", async () => {
    const h = final();
    const { body, plan } = await h.select();
    const archive = archiveOf(body.bundle);
    const meta = {
      choices: body.choices,
      basisHash: body.basisHash,
      confirmPlanHash: plan.planHash,
    };
    expect(() => readProjectArchive(archive, meta)).toThrow();
    const input = readFinalProjectArchive(archive, meta);
    const r = await h.run(JSON.parse(input.text), input.supplied);
    expect(r.ok && r.plan.status).toBe("ready");
    for (const k of ["secretValues", "organizationId", "targetId", "proof"])
      expect(() => readFinalProjectArchive(archive, { ...meta, [k]: "bad" })).toThrow();
    expect(() => readFinalProjectArchive(archive, { ...meta, confirmPlanHash: "bad" })).toThrow();
  });
});

describe("C3-C detached receipt", () => {
  it("verifies exactly 10min TTL, tampering, session/actor/tenant/role/hash and key changes; no V1 crossover", () => {
    const hash = `sha256:${"a".repeat(64)}`;
    const ctx = context(hash);
    const receipt = issueProjectPlanReceipt(secret, ctx, now);
    expect(Date.parse(receipt.expiresAt) - now).toBe(PREVIEW_TTL_MS);
    expect(verifyProjectPlanReceipt(secret, ctx, receipt, now + PREVIEW_TTL_MS - 1)).toBe(true);
    expect(verifyProjectPlanReceipt(secret, ctx, receipt, now + PREVIEW_TTL_MS)).toBe(false);
    expect(verifyProjectPlanReceipt(secret, ctx, receipt, now - 1)).toBe(false);
    expect(verifyProjectPlanReceipt(secret, ctx, receipt, Number.NaN)).toBe(false);
    for (const other of [
      { ...ctx, sessionId: "other" },
      { ...ctx, planHash: `sha256:${"b".repeat(64)}` },
      { ...ctx, actor: { ...actor, id: "other" } },
      { ...ctx, actor: { ...actor, organizationId: "other" } },
      { ...ctx, actor: { ...actor, role: "marketeur" as const } },
      { ...ctx, actor: { ...actor, isSuperAdmin: true } },
    ])
      expect(verifyProjectPlanReceipt(secret, other, receipt, now)).toBe(false);
    for (const bad of [
      { ...receipt, extra: 1 },
      { ...receipt, proof: "f".repeat(64) },
      { ...receipt, expiresAt: new Date(now + 1234).toISOString() },
      null,
      {},
    ])
      expect(verifyProjectPlanReceipt(secret, ctx, bad, now)).toBe(false);
    expect(verifyProjectPlanReceipt("other key", ctx, receipt, now)).toBe(false);
    const v1 = issuePreviewReceipt(secret, ctx, now);
    const oldProof = createHmac("sha256", secret)
      .update(
        JSON.stringify([
          "onir.bundle.preview.v1",
          actor.id,
          actor.organizationId,
          actor.role,
          actor.isSuperAdmin,
          ctx.sessionId,
          hash,
          v1.expiresAt,
        ]),
      )
      .digest("hex");
    expect(v1.proof === oldProof).toBe(true);
    expect(verifyPreviewReceipt(secret, ctx, v1, now)).toBe(true);
    expect(verifyPreviewReceipt(secret, ctx, receipt, now)).toBe(false);
    expect(verifyProjectPlanReceipt(secret, ctx, v1, now)).toBe(false);
  });
});

describe("AI creation review vs portable import", () => {
  const selectedTemplate = { publisherId: "onirtech", key: "catalog-test", version: "1.0.0" };
  const rendering = { rendering: "template" as const, selectedTemplate };
  function landing() {
    const h = final();
    const bundle = b3Fixture();
    const s = bundle.spec;
    s.project.legacySources = emptyLegacySources();
    s.project.ai = { mode: "inherit" };
    s.project.channels.page.params = { title: "Bienvenue" };
    s.dependencies.assets = [];
    h.f.ai({
      ...defaultAi,
      exact: "not_requested",
      response: { source: "organization_model", state: "review" },
    });
    const run = (
      deps: ProjectPreviewDependencies = creationReview(h.f.deps, rendering),
      extra: Record<string, unknown> = {},
    ) =>
      resolveProjectFinalPlan(
        deps,
        actor,
        sessionId,
        JSON.stringify({ bundle, choices: [], ...extra }),
        undefined,
        h.sign,
      );
    return { h, bundle, run };
  }
  it("skips three redundant prompts only for the wizard and reconstructs the exact plan with ordinary choices", async () => {
    const { h, run } = landing();
    const external = await run(h.f.deps);
    if (!external.ok) throw Error(JSON.stringify(external));
    expect(external.plan.status).toBe("choices_required");
    expect(
      external.draft.decisions
        .filter((d) => d.state === "choice_required")
        .map((d) => d.subject.kind),
    ).toEqual(["template", "legacy_sources", "response_ai"]);
    const review = await run();
    if (!review.ok || review.plan.status !== "confirmation_required")
      throw Error(JSON.stringify(review));
    expect(review.draft.basisHash).toBe(external.draft.basisHash);
    expect(review.plan.readyToProvision).toBe(false);
    expect(h.sign).not.toHaveBeenCalled();
    const choices = reviewedChoices(review.draft);
    expect(choices).toEqual(functionalChoices(external.draft));
    const body = { choices, basisHash: review.draft.basisHash };
    const replay = await run(h.f.deps, body);
    expect(replay).toEqual(review);
    const signed = await run(h.f.deps, { ...body, confirmPlanHash: review.plan.planHash });
    expect(signed.ok && signed.plan.status).toBe("ready");
    expect(h.sign).toHaveBeenCalledTimes(1);
  });
  it("requires installation, never grants an installation implicitly", async () => {
    const { h, run } = landing();
    h.f.assigned(false);
    const r = await run();
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.plan.status).toBe("choices_required");
    expect(
      r.draft.decisions.filter((d) => d.state === "choice_required").map((d) => d.allowedActions),
    ).toEqual([["install_template"]]);
    expect(h.sign).not.toHaveBeenCalled();
  });
  it("keeps nonempty compatibility settings and preferred response assignments explicit", async () => {
    const { h, run, bundle } = landing();
    h.f.ai(defaultAi);
    bundle.spec.project.ai = b3Fixture().spec.project.ai;
    bundle.spec.project.legacySources.flags.lien = true;
    const r = await run();
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(
      r.draft.decisions.filter((d) => d.state === "choice_required").map((d) => d.subject.kind),
    ).toEqual(["legacy_sources", "response_ai"]);
    expect(reviewedChoices(r.draft).map((d) => d.action)).toEqual(["reuse_template"]);
  });
  it("does not assume a different template version was selected", async () => {
    const { h, run } = landing();
    const r = await run(
      creationReview(h.f.deps, {
        ...rendering,
        selectedTemplate: { ...selectedTemplate, version: "2.0.0" },
      }),
    );
    if (!r.ok) throw Error(JSON.stringify(r));
    expect(r.plan.status).toBe("choices_required");
    expect(r.draft.decisions.find((d) => d.subject.kind === "template")?.state).toBe(
      "choice_required",
    );
  });
  it("rejects forged actions and stale bases before filling anything in", async () => {
    const { h, run } = landing();
    const external = await run(h.f.deps);
    if (!external.ok) throw Error(JSON.stringify(external));
    const choices = functionalChoices(external.draft);
    expect(
      await run(undefined, {
        basisHash: external.draft.basisHash,
        choices: [{ ...choices[0], action: "install_template" }],
      }),
    ).toMatchObject({ ok: false, status: 400 });
    h.f.assigned(false);
    expect(await run(undefined, { basisHash: external.draft.basisHash, choices })).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(h.sign).not.toHaveBeenCalled();
  });
  it.each(["composed", "choices_required"])(
    "opens the summary from %s without creating, signing or calling AI",
    async (status) => {
      const { h, run, bundle } = landing();
      const external = await run(h.f.deps);
      if (!external.ok) throw Error(JSON.stringify(external));
      const id = "00000000-0000-4000-8000-00000000b001";
      let flow = {
        ...rendering,
        id,
        stateToken: id,
        projectId: null,
        status,
        revisionId: id,
        revisionDigest: "current",
        generationHash: "available",
        choices: [],
        planBasisHash: status === "composed" ? null : external.draft.basisHash,
      };
      const revision = {
        id,
        status: "confirmed",
        canonicalDigest: "current",
        current: true,
        framing: {},
      };
      const result = {
        bundle,
        status: "spec_valid",
        revision,
        reusedResources: [],
        coverage: { blocking: [] },
      };
      const update = vi.fn(async (_org, _actor, _id, _token, patch) => {
        flow = { ...flow, ...patch };
        return flow;
      });
      const deps = {
        preview: h.f.deps,
        flows: { get: async () => flow, update },
        framing: {
          revisions: {
            getCurrent: async () => revision,
            getConfirmedCurrent: async () => revision,
            getById: async () => null,
          },
        },
        generation: { store: { find: async () => result } },
        signPlanReceipt: h.sign,
      } as unknown as ProjectCreationOrchestratorDependencies;
      const read = () => getProjectCreation(deps, actor, id, sessionId);
      const state =
        status === "composed"
          ? await resolveProjectCreation(deps, actor, { id: sessionId } as Session, id, {
              expectedState: id,
              choices: [],
            })
          : await read();
      expect(state.plan?.status).toBe("plan_ready");
      expect(state.plan?.choices).toEqual([]);
      expect(state.project).toBeNull();
      const summary = state.plan?.summary.join(" ");
      expect(summary).toContain("catalog-test (1.0.0)");
      expect(summary).toContain("réglages de votre organisation");
      expect(summary).not.toMatch(
        /legacy_sources|response_ai|starter-ui|sources historiques|compatibilité/,
      );
      expect(flow.choices).toHaveLength(3);
      expect((await read()).plan).toEqual(state.plan);
      expect(update).toHaveBeenCalledTimes(1);
      expect(h.sign).not.toHaveBeenCalled();
    },
  );
});
