import type { ProjectDiagnostic, RegistrationPolicy } from "./contracts";
import type { ProjectDecisionAction, ProjectDecisionSubject } from "./decision-draft";

export type FinalProjectOperation = Readonly<{
  subject: ProjectDecisionSubject | { kind: "configuration" };
  action:
    | ProjectDecisionAction
    | "materialize_configuration"
    | "import_verified_asset"
    | "defer_secret_value"
    | "recheck_project_capacity"
    | "recheck_storage_capacity";
  /** These operations describe a future transaction, not completed writes. */
}>;

export type ProjectPlanReceipt = Readonly<{ expiresAt: string; proof: string }>;

type Base = Readonly<{
  planVersion: 1;
  stage: "final_plan";
  specHash: string;
  basisHash: string;
  draftHash: string;
  structuralHash: string;
  functionalHash: string;
  operationalHash: string;
}>;
type Checked = Base &
  Readonly<{
    planHash: string;
    operations: readonly FinalProjectOperation[];
    requiredSecretRefs: readonly string[];
    activation: { requested: boolean; project: "inactive_only"; webhooks: "disabled_only" };
    registration: Extract<RegistrationPolicy, { kind: "explicit" }>;
    channels: Readonly<Record<"page" | "widget", { enabled: boolean; identificationMode: string }>>;
  }>;
/** A confirmed receipt attests the exact examined plan, not reserved capacity
 * or executed provisions. Deferred secret slots must be filled at commit. */
export type ProjectResolutionPlan =
  | (Base & {
      status: "blocked" | "choices_required" | "resolution_required";
      readyToProvision: false;
      issues: readonly ProjectDiagnostic[];
    })
  | (Checked & { status: "confirmation_required"; readyToProvision: false })
  | (Checked & {
      status: "confirmed_requires_secrets";
      readyToProvision: false;
      confirmation: ProjectPlanReceipt;
    })
  | (Checked & { status: "ready"; readyToProvision: true; confirmation: ProjectPlanReceipt });
