import type { ProjectCreationFlow } from "@/application/ports/project-creation-flow-store";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { ProjectSpec } from "@/domain/project-bundle/contracts";
import type {
  ProjectDecisionChoice,
  ProjectDecisionDraft,
} from "@/domain/project-bundle/decision-draft";
import { emptyLegacySources } from "../project-bundle/empty-legacy-sources";
import type { ProjectPreviewDependencies } from "../project-bundle/preview-resolution";

const inert = canonicalBundleJson(emptyLegacySources());

export function hasInertSources(spec: ProjectSpec) {
  return canonicalBundleJson(spec.project.legacySources) === inert;
}

// Only applies to a server-generated project from the authenticated wizard.
// A single possible action alone is never a reason to grant consent.
export function creationReview(
  preview: ProjectPreviewDependencies,
  flow: Pick<ProjectCreationFlow, "rendering" | "selectedTemplate">,
): ProjectPreviewDependencies {
  return {
    ...preview,
    previouslyDecided(spec, decision) {
      const subject = decision.subject;
      const action = decision.allowedActions[0];
      if (subject.kind === "legacy_sources")
        return action === "preserve_legacy_sources" && hasInertSources(spec);
      if (subject.kind === "response_ai")
        return action === "inherit_response_route" && spec.project.ai.mode === "inherit";
      if (
        subject.kind !== "template" ||
        action !== "reuse_template" ||
        flow.rendering !== "template"
      )
        return false;
      const selected = flow.selectedTemplate;
      const dep = spec.dependencies.templates.find((t) => t.ref === subject.ref);
      return (
        selected !== null &&
        dep !== undefined &&
        dep.publisherId === selected.publisherId &&
        dep.key === selected.key &&
        dep.version === selected.version &&
        Object.values(spec.project.channels).some((c) => c.enabled && c.templateRef === dep.ref)
      );
    },
  };
}

// Canonical, complete inputs for the normal confirmation, commit and replay.
export function reviewedChoices(draft: ProjectDecisionDraft): ProjectDecisionChoice[] {
  return draft.decisions.flatMap((d) =>
    d.state === "selected" ? [{ key: d.key, action: d.action }] : [],
  );
}
