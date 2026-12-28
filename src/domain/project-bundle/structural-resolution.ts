import type { ProjectDecision, ProjectDecisionDraft } from "./decision-draft";

/** B1 resolves identity only. Even identified targets require later checks
 * (assets, records, native compilation, quotas, permissions and transaction). */
export type ProjectStructureSubject = Extract<ProjectDecision["subject"], { ref: string }> & {
  kind: "template" | "model" | "model_version" | "privacy" | "profile";
};

export type ProjectStructureItem = Readonly<{
  key: string;
  subject: ProjectStructureSubject;
  action: ProjectDecision["action"];
  state:
    | "choice_required"
    | "resolution_required"
    | "blocked"
    | "existing_target"
    | "installation_candidate"
    | "creation_candidate"
    | "profile_assignment_candidate";
  /** Stable diagnostic, never a native identity, content or SQL. */
  code: string;
}>;

export type ProjectStructuralResolution = Readonly<{
  structureVersion: 1;
  stage: "structural_resolution";
  status: "blocked" | "choices_required" | "resolution_required" | "targets_identified";
  readyToProvision: false;
  basisHash: ProjectDecisionDraft["basisHash"];
  draftHash: ProjectDecisionDraft["draftHash"];
  /** Comparison only, bound to private native identities, not a receipt. */
  structuralHash: string;
  items: readonly ProjectStructureItem[];
}>;
