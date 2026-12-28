import type { ProjectDecisionAction, ProjectDecisionSubject } from "./decision-draft";

/** Still not an executable plan: external calls, secrets, quotas and resource
 * materialization are excluded. A deferred slot is NOT a supplied value. */
export type ProjectOperationalItem = Readonly<{
  key: string;
  subject: ProjectDecisionSubject;
  action: ProjectDecisionAction | null;
  state:
    | "choice_required"
    | "resolution_required"
    | "blocked"
    | "candidate_checked"
    | "value_required_at_commit";
  code: string;
}>;
export type ProjectOperationalResolution = Readonly<{
  operationalVersion: 1;
  stage: "operational_resolution";
  status: "blocked" | "choices_required" | "resolution_required" | "candidates_checked";
  readyToProvision: false;
  basisHash: string;
  draftHash: string;
  structuralHash: string;
  functionalHash: string;
  operationalHash: string;
  items: readonly ProjectOperationalItem[];
}>;
