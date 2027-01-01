import type { ProjectFramingDraft } from "./brief-framing";
import { isCollection, type renderingPolicy } from "./creation-rendering";
import type { ProjectSpecGenerationResult } from "./spec-generation";

// Only narrow a collection already materialized in the validated server draft.
// Never infer a destination from a label, source, field signature or model order.
export function collectionOptions(
  saved: ProjectSpecGenerationResult,
  framing: ProjectFramingDraft,
  policy: ReturnType<typeof renderingPolicy>,
) {
  const { bundle, coverage } = saved;
  if (
    !bundle ||
    policy.issues.length ||
    !bundle.spec.project.channels[policy.criteria.surface].enabled ||
    !(
      policy.form ||
      (policy.chatCollection && bundle.spec.project.config.collectionMode === "ai")
    ) ||
    !Array.isArray(coverage.capabilities) ||
    !Array.isArray(coverage.mandatoryContracts) ||
    !Array.isArray(coverage.decisions) ||
    saved.status !== "blocked" ||
    !saved.specValid ||
    !saved.revision?.current ||
    !coverage.blocking.length ||
    coverage.mandatoryContracts.some((c) => !c.bound) ||
    coverage.decisions.some((d) => !d.consistent)
  )
    return [];
  const gaps = coverage.capabilities.filter((c) => !c.covered);
  if (
    !gaps.length ||
    !gaps.every(
      (c) =>
        isCollection(c.capability) &&
        [
          "template_form_missing",
          "capability_role_ambiguous",
          "collection_target_required",
        ].includes(c.reason ?? ""),
    ) ||
    !coverage.blocking.every((g) =>
      gaps.some(
        (c) =>
          (g.code === "capability_not_covered" &&
            g.path === `/coverage/capabilities/${c.capability}`) ||
          (g.code === "capability_role_ambiguous" &&
            g.path === `/coverage/capabilities/${c.capability}/role`),
      ),
    )
  )
    return [];
  const { project, dependencies } = bundle.spec;
  if (
    !framing.brief.requestedCapabilities.some(isCollection) ||
    !["collect", "hybrid"].includes(String(project.config.mission)) ||
    project.registration.kind !== "explicit"
  )
    return [];
  const profile = project.registration.profileModelRef;
  return project.config.fiches.flatMap((f) => {
    const m = dependencies.models.find((m) => m.ref === f.sourceModelRef);
    if (!m || m.ref === profile || f.key !== m.definition.key || !f.fields.length) return [];
    return [{ key: f.key, label: m.definition.label }];
  });
}

export function selectCollectionTarget(
  saved: ProjectSpecGenerationResult,
  framing: ProjectFramingDraft,
  policy: ReturnType<typeof renderingPolicy>,
  key: string,
) {
  const bundle = saved.bundle;
  if (!bundle || !collectionOptions(saved, framing, policy).some((o) => o.key === key)) return null;
  const { project } = bundle.spec;
  const fiches = project.config.fiches.filter((f) => f.key === key);
  if (fiches.length !== 1) return null;
  const coverage = saved.coverage;
  return {
    bundle: {
      ...bundle,
      spec: { ...bundle.spec, project: { ...project, config: { ...project.config, fiches } } },
    },
    coverage: {
      ...coverage,
      complete: true,
      blocking: [],
      capabilities: coverage.capabilities.map((c) =>
        isCollection(c.capability) ? { ...c, covered: true, reason: null } : c,
      ),
      evidence: (coverage.evidence ?? []).map((e) =>
        isCollection(e.capability) ? { ...e, resourceRefs: [key] } : e,
      ),
    },
  };
}
