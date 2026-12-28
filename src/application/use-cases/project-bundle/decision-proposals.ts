import { createHash } from "node:crypto";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { ProjectResolutionPreview, ProjectSpec } from "@/domain/project-bundle/contracts";
import type {
  ProjectDecision,
  ProjectDecisionAction,
  ProjectDecisionSubject,
} from "@/domain/project-bundle/decision-draft";

export function decisionDigest(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalBundleJson(value)).digest("hex")}`;
}

/** Project the trusted C2 observations to a finite set of intentions. No
 * client's path, UUID or action string is used to locate a target. Do not
 * turn any C2 diagnostic into a verified native resolution. */
export function decisionProposals(spec: ProjectSpec, p: ProjectResolutionPreview) {
  const decisions: ProjectDecision[] = [];
  const keys = new Set<string>();
  const base = (subject: ProjectDecisionSubject, observation: string) => {
    const key = decisionDigest(["onir.project.decision.subject.v1", subject]);
    if (keys.has(key)) throw new Error("Duplicate project decision subject");
    keys.add(key);
    return { key, subject, observation };
  };
  const automatic = (
    subject: ProjectDecisionSubject,
    observation: string,
    action: ProjectDecisionAction,
  ) =>
    decisions.push({
      ...base(subject, observation),
      state: "automatic",
      action,
      allowedActions: [],
    });
  const choice = (
    subject: ProjectDecisionSubject,
    observation: string,
    action: ProjectDecisionAction,
  ) =>
    decisions.push({
      ...base(subject, observation),
      state: "choice_required",
      action: null,
      allowedActions: [action],
    });
  const pending = (subject: ProjectDecisionSubject, observation: string, blocked = false) =>
    decisions.push({
      ...base(subject, observation),
      state: blocked ? "blocked" : "resolution_required",
      action: null,
      allowedActions: [],
    });

  const project = { kind: "project" } as const;
  if (
    p.access.nativeFields === "blocked" ||
    p.access.channelPolicy === "blocked" ||
    p.operational.capacity === "blocked"
  )
    pending(project, "project_native_policy_or_capacity_blocked", true);
  else if (spec.project.type === "specifique") pending(project, "local_app_user_binding_required");
  else automatic(project, "new_project_only", "create_project_inactive");

  const access = { kind: "access" } as const;
  if (p.access.registration.kind === "legacy_unknown" || p.access.channelPolicy === "blocked")
    pending(access, "access_policy_unresolved", true);
  else automatic(access, "explicit_policy_unchanged", "preserve_access_policy");

  for (const t of p.templates) {
    const subject = { kind: "template", ref: t.ref } as const;
    if (
      t.compatibility === "incompatible" ||
      t.availability === "unavailable" ||
      (t.availability === "available" && !t.installationAllowed)
    )
      pending(subject, "template_incompatible_or_forbidden", true);
    else if (
      t.channels.length === 0 ||
      p.diagnostics.some(
        (d) =>
          d.code === "template_health_unknown" &&
          d.path ===
            `/spec/dependencies/templates/${spec.dependencies.templates.findIndex((dep) => dep.ref === t.ref)}`,
      )
    )
      pending(subject, "template_health_or_surface_unresolved");
    else if (t.knowledge === "verified_manifest" && t.availability === "installed")
      choice(subject, t.compatibility, "reuse_template");
    else if (t.knowledge === "verified_manifest" && t.availability === "available")
      choice(subject, t.compatibility, "install_template");
    else pending(subject, t.availability);
  }

  for (const m of p.models) {
    const subject = { kind: "model", ref: m.ref } as const;
    if (m.decision === "create_candidate") choice(subject, m.decision, "create_model");
    else if (m.decision === "reuse_review") choice(subject, m.policy.access, "reuse_model");
    else pending(subject, m.decision, m.decision === "blocked");
    for (const v of m.versions) {
      const version = { kind: "model_version", ref: v.ref } as const;
      if (m.decision === "create_candidate")
        automatic(version, "new_model_history_candidate", "create_model_version");
      else if (m.decision === "reuse_review" && v.state === "structural_match")
        choice(version, v.state, "reuse_model_version");
      else pending(version, v.state, m.decision === "blocked");
    }
  }
  for (const policy of p.access.privacy) {
    const subject = { kind: "privacy", ref: policy.ref } as const;
    if (policy.state === "create_candidate") choice(subject, policy.state, "create_privacy_policy");
    else if (policy.state === "reuse_review") choice(subject, policy.state, "reuse_privacy_policy");
    else pending(subject, policy.state, policy.state === "blocked" || policy.state === "collision");
  }
  if (p.access.profile.ref !== null) {
    const subject = { kind: "profile", ref: p.access.profile.ref } as const;
    const state = p.access.profile.state;
    if (state === "create_candidate" || state === "reuse_review")
      choice(subject, state, "assign_profile");
    else pending(subject, state, state === "blocked");
  }

  for (const r of p.sources.records) {
    const subject = { kind: "record", ref: r.ref } as const;
    if (r.state === "create_review") choice(subject, r.state, "create_record");
    else pending(subject, r.state, r.state === "blocked");
  }
  for (const s of p.sources.models) {
    const subject = { kind: "source_model", ref: s.ref } as const;
    if (s.state === "disabled") automatic(subject, s.state, "preserve_source_disabled");
    else if (s.state === "empty") automatic(subject, s.state, "preserve_empty_selection");
    else if (s.state === "review") {
      const target = p.models.find((m) => m.ref === s.ref);
      if (target?.decision === "create_candidate" || target?.decision === "reuse_review")
        choice(subject, s.state, "expose_declared_source");
      else pending(subject, "source_model_resolution_required");
    } else pending(subject, s.state, true);
  }
  for (const r of p.sources.resources) pending({ kind: "source_resource", ref: r.ref }, r.state);
  if (p.sources.legacy === "legacy_unknown")
    pending({ kind: "legacy_sources" }, p.sources.legacy, true);
  else choice({ kind: "legacy_sources" }, p.sources.legacy, "preserve_legacy_sources");

  for (const v of p.viewGraph.views) {
    const subject = { kind: "view", ref: v.ref } as const;
    if (v.state === "compiled_review") choice(subject, v.state, "create_view");
    else pending(subject, v.state, v.state === "blocked");
  }
  for (const a of p.viewGraph.attachments) {
    const subject = { kind: "attachment", ref: a.ref } as const;
    if (a.kind === "declared" && a.state === "review")
      choice(subject, a.state, "create_attachment");
    else if (a.kind === "declared" && a.state === "disabled")
      automatic(subject, a.state, "preserve_attachment_disabled");
    else pending(subject, a.state, a.state === "blocked");
  }
  for (const b of p.viewGraph.bindings) {
    const subject = {
      kind: "binding",
      ref: b.templateRef,
      surface: b.surface,
      contractKey: b.contractKey,
    } as const;
    if (b.state === "review") choice(subject, b.state, "publish_binding");
    else if (b.state === "mask_default_review") choice(subject, b.state, "mask_default_binding");
    else if (b.state === "unbound_review") automatic(subject, b.state, "leave_binding_unbound");
    else pending(subject, b.state, b.state === "blocked");
  }

  for (const a of p.operational.assets) {
    const subject = { kind: "asset", ref: a.ref } as const;
    if (a.state === "package_reuse_review") {
      const targets = spec.dependencies.templates.filter((t) => t.packageAssetRef === a.ref);
      const candidates =
        targets.length > 0 &&
        targets.every((t) =>
          decisions.some(
            (d) =>
              d.subject.kind === "template" &&
              d.subject.ref === t.ref &&
              d.state === "choice_required",
          ),
        );
      if (candidates) choice(subject, a.state, "reuse_template_package");
      else pending(subject, "package_template_resolution_required");
    } else pending(subject, a.state, a.state === "blocked");
  }
  for (const h of p.operational.webhooks) {
    const subject = { kind: "webhook", ref: h.ref } as const;
    if (h.state === "review" || h.state === "secrets_required")
      choice(subject, h.state, "create_webhook_disabled");
    else pending(subject, h.state, h.state === "blocked");
  }
  for (const s of p.operational.secrets)
    pending({ kind: "secret", ref: s.ref }, s.state, s.state === "blocked");
  const ai = p.operational.ai.state;
  if (ai === "exact_review") choice({ kind: "response_ai" }, ai, "assign_preferred_model");
  else if (ai === "inherit_review") choice({ kind: "response_ai" }, ai, "inherit_response_route");
  else pending({ kind: "response_ai" }, ai, ai === "blocked");
  // The assistant route is an observation of creation capabilities, not a
  // response assignment for the new project. No assistant target choice here.
  pending({ kind: "capacity" }, p.operational.capacity, p.operational.capacity === "blocked");
  if (p.operational.storage.state !== "not_required")
    pending(
      { kind: "storage" },
      p.operational.storage.state,
      p.operational.storage.state === "blocked",
    );
  return decisions;
}
