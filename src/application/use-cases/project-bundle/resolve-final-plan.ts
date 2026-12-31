import { type Actor, assertCan, organizationOf } from "@/application/actor";
import type { ProjectPlanReceipt, ProjectResolutionPlan } from "@/domain/project-bundle/final-plan";
import { parseProjectFinalRequest } from "@/infrastructure/project-bundle/parse-project-decision-request";
import { decisionDigest } from "./decision-proposals";
import { finalPlanCoverage } from "./final-plan-coverage";
import type { ProjectPreviewDependencies } from "./preview-resolution";
import { inspectProjectOperational } from "./resolve-operational";

function conflict(code: string) {
  return { ok: false as const, status: 409 as const, issues: [{ code, path: "/confirmPlanHash" }] };
}

/** Internal reconstruction, usable later by D. Never consumes client facts
 * or a previously returned plan; the only authority is fresh server state. */
export async function inspectProjectFinalPlan(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  sessionId: string,
  text: string,
  supplied?: ReadonlyMap<string, Buffer>,
) {
  assertCan(actor, "links:create");
  assertCan(actor, "project:read");
  assertCan(actor, "project:write");
  const org = organizationOf(actor);
  if (!sessionId) throw Error("Missing session");
  const parsed = parseProjectFinalRequest(text);
  if (!parsed.ok) return { ...parsed, status: 400 as const };
  const { input } = parsed;
  const decisionText = JSON.stringify({
    bundle: JSON.parse(input.bundleText),
    choices: input.choices,
    ...(input.basisHash ? { basisHash: input.basisHash } : {}),
  });
  const r = await inspectProjectOperational(deps, actor, decisionText, supplied);
  if (!r.ok) return r;
  const { draft, structure, functional, operational, spec, preview } = r;
  const base = {
    planVersion: 1,
    stage: "final_plan",
    specHash: draft.specHash,
    basisHash: draft.basisHash,
    draftHash: draft.draftHash,
    structuralHash: structure.structuralHash,
    functionalHash: functional.functionalHash,
    operationalHash: operational.operationalHash,
  } as const;
  const pending = (
    status: "blocked" | "choices_required" | "resolution_required",
    code: string,
  ): ProjectResolutionPlan => ({
    ...base,
    status,
    readyToProvision: false,
    issues: [{ code, path: "/spec" }],
  });
  let plan: ProjectResolutionPlan;
  if (
    draft.status === "blocked" ||
    preview.status === "blocked" ||
    operational.status === "blocked"
  )
    plan = pending("blocked", "project_final_observations_blocked");
  else if (draft.status === "choices_required" || operational.status === "choices_required")
    plan = pending("choices_required", "project_final_choices_required");
  else if (
    structure.status !== "targets_identified" ||
    functional.status !== "candidates_checked" ||
    operational.status !== "candidates_checked"
  )
    plan = pending("resolution_required", "project_final_evidence_required");
  // The inherited V1 report is incomplete for declared assets/slots/refs.
  // Those placeholders may advance only through the coverage checks below.
  // No warning, omission or otherwise unexplained incompleteness is accepted.
  else if (
    spec.exportReport &&
    ((spec.exportReport.complete !== true &&
      spec.dependencies.assets.length === 0 &&
      spec.dependencies.secrets.length === 0 &&
      spec.dependencies.recordReferences.length === 0) ||
      !Array.isArray(spec.exportReport.warnings) ||
      spec.exportReport.warnings.length !== 0 ||
      !Array.isArray(spec.exportReport.omissions) ||
      spec.exportReport.omissions.length !== 0)
  )
    plan = pending("resolution_required", "project_final_export_report_review_required");
  else {
    const operations = finalPlanCoverage(r);
    const registration = spec.project.registration;
    if (!operations || registration.kind !== "explicit")
      plan = pending("resolution_required", "project_final_coverage_required");
    else {
      const requiredSecretRefs = spec.dependencies.secrets.map((s) => s.ref);
      const review = {
        ...base,
        operations,
        requiredSecretRefs,
        activation: draft.activation,
        registration,
        channels: {
          page: {
            enabled: spec.project.channels.page.enabled,
            identificationMode: spec.project.channels.page.identificationMode,
          },
          widget: {
            enabled: spec.project.channels.widget.enabled,
            identificationMode: spec.project.channels.widget.identificationMode,
          },
        },
      };
      plan = {
        ...review,
        status: "confirmation_required",
        readyToProvision: false,
        planHash: decisionDigest({
          domain: "onir.project.final.plan.v1",
          context: {
            actorId: actor.id,
            organizationId: org,
            role: actor.role,
            isSuperAdmin: actor.isSuperAdmin,
            sessionId,
          },
          review,
          // Digests above already bind the private B1/B3 facts; retain the
          // exact graph and byte evidence in the internal result for D.
          verifiedAssets: r.verifiedAssets,
        }),
      };
    }
  }
  if (plan.status === "confirmation_required")
    deps.observe?.("review", { tone: "ok", metrics: { operations: plan.operations.length } });
  if (input.confirmPlanHash !== undefined) {
    if (plan.status !== "confirmation_required") return conflict("project_plan_not_confirmable");
    if (plan.planHash !== input.confirmPlanHash) return conflict("project_plan_changed");
  }
  return { ...r, plan, confirmationRequested: input.confirmPlanHash !== undefined };
}

/** Explicit public projection. The signer is a server-side dependency; HTTP
 * reauthorizes before issuing. No target identities, Spec, bytes or secrets. */
export async function resolveProjectFinalPlan(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  sessionId: string,
  text: string,
  supplied: ReadonlyMap<string, Buffer> | undefined,
  issue: (planHash: string) => Promise<ProjectPlanReceipt>,
) {
  const r = await inspectProjectFinalPlan(deps, actor, sessionId, text, supplied);
  if (!r.ok) return r;
  const { draft } = r;
  let plan = r.plan;
  if (r.confirmationRequested && plan.status === "confirmation_required") {
    const confirmation = await issue(plan.planHash);
    deps.observe?.("receipt", { tone: "ok" });
    plan = plan.requiredSecretRefs.length
      ? { ...plan, status: "confirmed_requires_secrets", readyToProvision: false, confirmation }
      : { ...plan, status: "ready", readyToProvision: true, confirmation };
  }
  return { ok: true as const, draft, plan };
}
