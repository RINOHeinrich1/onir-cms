import { type Actor, assertCan, organizationOf } from "@/application/actor";
import type {
  ProjectDiagnostic,
  ProjectResolutionPreview,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";
import type { ProjectDecision, ProjectDecisionDraft } from "@/domain/project-bundle/decision-draft";
import { parseProjectDecisionRequest } from "@/infrastructure/project-bundle/parse-project-decision-request";
import { decisionDigest, decisionProposals } from "./decision-proposals";
import {
  inspectProjectResolutionForPlanner,
  type ProjectPreviewDependencies,
  type ProjectStructuralFacts,
} from "./preview-resolution";

export type ProjectDecisionResult =
  | { ok: false; status: 400 | 409; issues: readonly ProjectDiagnostic[] }
  | { ok: true; preview: ProjectResolutionPreview; draft: ProjectDecisionDraft };

/** A draft reconstructed from server facts on every request. Partial/full
 * choice sets are intentions only. No persistence or authorization receipt. */
export async function prepareProjectDecisionDraft(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
): Promise<ProjectDecisionResult> {
  const result = await inspectProjectDecisionDraft(deps, actor, text);
  return result.ok ? { ok: true, preview: result.preview, draft: result.draft } : result;
}

type DecisionInspection =
  | Extract<ProjectDecisionResult, { ok: false }>
  | (Extract<ProjectDecisionResult, { ok: true }> & {
      spec: ProjectSpec;
      structuralFacts: ProjectStructuralFacts;
    });

/** Internal composition entry point; no second snapshot, no submitted facts. */
export async function inspectProjectDecisionDraft(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
): Promise<DecisionInspection> {
  assertCan(actor, "links:create");
  assertCan(actor, "project:read");
  assertCan(actor, "project:write");
  const organizationId = organizationOf(actor);
  const request = parseProjectDecisionRequest(text);
  if (!request.ok) return { ...request, status: 400 };
  const { input } = request;
  const observed = await inspectProjectResolutionForPlanner(deps, actor, input.bundleText);
  if (!observed.ok) return { ...observed, status: 400 };
  deps.observe?.("decisions", { metrics: { choices: request.input.choices.length } });
  const { preview, spec } = observed;
  const proposals = decisionProposals(spec, preview);
  const activation = {
    requested: spec.project.activationRequested,
    project: "inactive_only",
    webhooks: "disabled_only",
  } as const;
  const basisHash = decisionDigest({
    domain: "onir.project.decision.basis.v1",
    actor: { id: actor.id, organizationId, role: actor.role, isSuperAdmin: actor.isSuperAdmin },
    previewHash: preview.previewHash,
    specHash: preview.specHash,
    proposals,
    activation,
  });
  // Never apply choices to a changed Spec, permission context or snapshot.
  // Refresh from scratch; no silent carry-forward.
  if (input.basisHash !== undefined && input.basisHash !== basisHash)
    return {
      ok: false,
      status: 409,
      issues: [{ code: "decision_basis_changed", path: "/basisHash" }],
    };
  const blocked = preview.status === "blocked" || proposals.some((d) => d.state === "blocked");
  if (blocked && input.choices.length > 0)
    return {
      ok: false,
      status: 409,
      issues: [{ code: "decision_preview_blocked", path: "/choices" }],
    };
  const byKey = new Map(proposals.map((d) => [d.key, d]));
  const choices = new Map(input.choices.map((c) => [c.key, c.action]));
  for (const [i, c] of input.choices.entries()) {
    const proposed = byKey.get(c.key);
    if (proposed?.state !== "choice_required" || !proposed.allowedActions.includes(c.action))
      return {
        ok: false,
        status: 400,
        issues: [{ code: "decision_choice_not_offered", path: `/choices/${i}` }],
      };
  }
  // Input order is not authority. Canonical order comes from the proposal
  // list. A new complete submission replaces, rather than merges, the old one.
  const decisions = proposals.map((d): ProjectDecision => {
    // Validate submitted choices first. Only an offered, unique action can be
    // inferred. Keep it selected so the unmodified commit can replay it.
    const action =
      choices.get(d.key) ??
      (!blocked &&
      d.state === "choice_required" &&
      d.allowedActions.length === 1 &&
      deps.previouslyDecided?.(spec, d)
        ? d.allowedActions[0]
        : undefined);
    return action !== undefined && d.state === "choice_required"
      ? { ...d, state: "selected", action }
      : d;
  });
  const status = blocked
    ? "blocked"
    : decisions.some((d) => d.state === "choice_required")
      ? "choices_required"
      : "resolution_required";
  const draft: ProjectDecisionDraft = {
    decisionVersion: 1,
    stage: "decision_draft",
    status,
    readyToProvision: false,
    specHash: preview.specHash,
    previewHash: preview.previewHash,
    basisHash,
    draftHash: decisionDigest({ domain: "onir.project.decision.draft.v1", basisHash, decisions }),
    decisions,
    activation,
  };
  return { ok: true, preview, draft, spec, structuralFacts: observed.structuralFacts };
}
