import type { ProjectReference } from "./contracts";

/** Local intentions only, not part of onir.project-bundle. A future planner
 * must resolve their actual targets and native invariants before commitment. */
export const PROJECT_DECISION_ACTIONS = [
  "create_project_inactive",
  "preserve_access_policy",
  "reuse_template",
  "install_template",
  "create_model",
  "reuse_model",
  "create_model_version",
  "reuse_model_version",
  "create_privacy_policy",
  "reuse_privacy_policy",
  "assign_profile",
  "create_record",
  "preserve_source_disabled",
  "preserve_empty_selection",
  "expose_declared_source",
  "preserve_legacy_sources",
  "create_view",
  "create_attachment",
  "preserve_attachment_disabled",
  "publish_binding",
  "mask_default_binding",
  "leave_binding_unbound",
  "reuse_template_package",
  "create_webhook_disabled",
  "inherit_response_route",
  "assign_preferred_model",
] as const;
export type ProjectDecisionAction = (typeof PROJECT_DECISION_ACTIONS)[number];

export type ProjectDecisionSubject =
  | { kind: "project" | "access" | "legacy_sources" | "response_ai" | "capacity" | "storage" }
  | {
      kind:
        | "template"
        | "model"
        | "model_version"
        | "privacy"
        | "profile"
        | "record"
        | "source_model"
        | "source_resource"
        | "view"
        | "attachment"
        | "asset"
        | "webhook"
        | "secret";
      ref: ProjectReference;
    }
  | {
      kind: "binding";
      ref: ProjectReference;
      surface: "page" | "widget";
      contractKey: string;
    };

export type ProjectDecisionChoice = Readonly<{ key: string; action: ProjectDecisionAction }>;
type DecisionBase = Readonly<{
  key: string;
  subject: ProjectDecisionSubject;
  /** A C2 observation/diagnostic code, never a resource value or native ID. */
  observation: string;
}>;
export type ProjectDecision = DecisionBase &
  (
    | { state: "automatic"; action: ProjectDecisionAction; allowedActions: readonly [] }
    | { state: "choice_required"; action: null; allowedActions: readonly ProjectDecisionAction[] }
    | {
        state: "selected";
        action: ProjectDecisionAction;
        allowedActions: readonly ProjectDecisionAction[];
      }
    | { state: "resolution_required" | "blocked"; action: null; allowedActions: readonly [] }
  );

export type ProjectDecisionDraft = Readonly<{
  decisionVersion: 1;
  stage: "decision_draft";
  status: "blocked" | "choices_required" | "resolution_required";
  readyToProvision: false;
  specHash: string;
  previewHash: string;
  /** Binds a full replacement choice set to current server observations.
   * Neither hash is a receipt, signature, nonce, reservation or permission. */
  basisHash: string;
  draftHash: string;
  decisions: readonly ProjectDecision[];
  activation: {
    requested: boolean;
    project: "inactive_only";
    webhooks: "disabled_only";
  };
}>;
