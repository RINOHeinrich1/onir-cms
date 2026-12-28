import type { ProjectDecisionAction, ProjectDecisionSubject } from "./decision-draft";

export type ProjectFunctionalItem = Readonly<{
  key: string;
  subject: ProjectDecisionSubject | { kind: "configuration" };
  action: ProjectDecisionAction | null;
  state: "choice_required" | "resolution_required" | "blocked" | "candidate_checked";
  code: string;
}>;

/** Validation of selected functional candidates, not an executable plan.
 * Checked means native shape/policy checks only; runtime/bytes/publication
 * and final transaction still need their own checks. */
export type ProjectFunctionalResolution = Readonly<{
  functionalVersion: 1;
  stage: "functional_resolution";
  status: "blocked" | "choices_required" | "resolution_required" | "candidates_checked";
  readyToProvision: false;
  basisHash: string;
  draftHash: string;
  structuralHash: string;
  functionalHash: string;
  items: readonly ProjectFunctionalItem[];
}>;
