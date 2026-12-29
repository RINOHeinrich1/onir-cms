import { ValidationError } from "@/application/errors";
import type {
  FinalProjectOperation,
  ProjectResolutionPlan,
} from "@/domain/project-bundle/final-plan";
import type { Action } from "@/domain/rbac";

export type ProjectFinalCommitRoute = "bundle_import" | "ai_creation";
type ConfirmedProjectPlan = Extract<ProjectResolutionPlan, { status: "confirmation_required" }>;
type PlanAction = FinalProjectOperation["action"];

const COMMIT_ROUTES: readonly ProjectFinalCommitRoute[] = ["bundle_import", "ai_creation"];

/** Closed-world matrix: every server plan action has an explicit rule using
 * the native RBAC Action union. Adding a plan action without a rule fails
 * compilation, and an unknown runtime action is refused explicitly. */
const ACTION_RULES = {
  create_project_inactive: ["links:create", "project:write"],
  preserve_access_policy: ["project:read", "project:write"],
  reuse_template: ["visualtemplates:read", "visualtemplates:list"],
  install_template: ["visualtemplates:install", "visualtemplates:read", "visualtemplates:list"],
  create_model: ["fiches_collecte:create", "fiches_collecte:update", "fiches_collecte:read"],
  reuse_model: ["fiches_collecte:read"],
  create_model_version: ["fiches_collecte:update", "fiches_collecte:read"],
  reuse_model_version: ["fiches_collecte:read"],
  create_privacy_policy: ["confidentialites:create", "confidentialites:read"],
  reuse_privacy_policy: ["confidentialites:read"],
  assign_profile: ["links:update", "fiches_collecte:read"],
  create_record: ["links:import_data", "fiches_collecte:create", "confidentialites:read"],
  preserve_source_disabled: ["fiches_collecte:read", "project:read"],
  preserve_empty_selection: ["fiches_collecte:read", "project:read"],
  expose_declared_source: ["links:import_data", "project:read"],
  preserve_legacy_sources: ["project:read", "project:write"],
  create_view: ["project:write"],
  create_attachment: ["project:write"],
  preserve_attachment_disabled: ["project:write"],
  publish_binding: ["visualtemplates:create", "visualtemplates:read", "project:write"],
  mask_default_binding: ["visualtemplates:create", "visualtemplates:read", "project:write"],
  leave_binding_unbound: ["visualtemplates:read", "project:read"],
  reuse_template_package: [
    "visualtemplates:upload",
    "visualtemplates:read",
    "visualtemplates:list",
  ],
  create_webhook_disabled: ["webhooks:create", "visualtemplates:read"],
  inherit_response_route: ["ai:read", "ai:list"],
  assign_preferred_model: ["ai:assign", "ai:read", "ai:list"],
  materialize_configuration: ["links:create", "project:write"],
  import_verified_asset: ["links:import_data", "links:update"],
  defer_secret_value: ["project:write"],
  recheck_project_capacity: ["project:read"],
  recheck_storage_capacity: ["project:read"],
} as const satisfies Record<PlanAction, readonly Action[]>;

/** Server-determined path: the client never chooses its route or permissions.
 * An external bundle always requires links:import, including on the future AI
 * route; links:create can never substitute for import permission. */
export function requiredFinalProjectCommitActions(
  plan: Pick<ConfirmedProjectPlan, "operations">,
  route: ProjectFinalCommitRoute,
  externalBundle = true,
): Action[] {
  if (!COMMIT_ROUTES.includes(route)) throw new ValidationError("Parcours de commit inconnu");
  const actions = new Set<Action>(["project:read", "project:write", "links:create", "links:list"]);
  if (externalBundle || route === "bundle_import") actions.add("links:import");
  for (const operation of plan.operations) {
    const action: string = operation.action;
    if (!Object.hasOwn(ACTION_RULES, action)) throw new ValidationError("Action de plan inconnue");
    for (const permission of ACTION_RULES[action as PlanAction]) actions.add(permission);
  }
  return [...actions];
}
