import type { ProjectResolutionPlan } from "@/domain/project-bundle/final-plan";
import type { Action } from "@/domain/rbac";

export type ProjectFinalCommitRoute = "bundle_import" | "ai_creation";
type ConfirmedProjectPlan = Extract<ProjectResolutionPlan, { status: "confirmation_required" }>;

/** Server-determined path: the client never chooses its route or permissions.
 * Bundle imports require import rights; AI-assisted creation requires creation
 * rights but never substitutes for links:import. Resource permissions derive
 * exclusively from the freshly reconstructed server plan operations. */
export function requiredFinalProjectCommitActions(
  plan: Pick<ConfirmedProjectPlan, "operations">,
  route: ProjectFinalCommitRoute,
): Action[] {
  const actions = new Set<Action>(["project:read", "project:write", "links:create", "links:list"]);
  if (route === "bundle_import") actions.add("links:import");
  for (const operation of plan.operations) {
    switch (operation.action) {
      case "install_template":
        actions.add("visualtemplates:install");
        actions.add("visualtemplates:read");
        actions.add("visualtemplates:list");
        break;
      case "reuse_template":
        actions.add("visualtemplates:read");
        actions.add("visualtemplates:list");
        break;
      case "create_model":
        actions.add("fiches_collecte:create");
        actions.add("fiches_collecte:update");
        actions.add("fiches_collecte:read");
        break;
      case "reuse_model":
        actions.add("fiches_collecte:read");
        break;
      case "create_model_version":
        actions.add("fiches_collecte:update");
        actions.add("fiches_collecte:read");
        break;
      case "reuse_model_version":
        actions.add("fiches_collecte:read");
        break;
      case "create_privacy_policy":
        actions.add("confidentialites:create");
        actions.add("confidentialites:read");
        break;
      case "reuse_privacy_policy":
        actions.add("confidentialites:read");
        break;
      case "assign_profile":
        actions.add("links:update");
        actions.add("fiches_collecte:read");
        break;
      case "create_record":
        actions.add("links:import_data");
        actions.add("fiches_collecte:create");
        actions.add("confidentialites:read");
        break;
      case "publish_binding":
      case "mask_default_binding":
        actions.add("visualtemplates:create");
        actions.add("visualtemplates:read");
        break;
      case "create_webhook_disabled":
        actions.add("webhooks:create");
        actions.add("visualtemplates:read");
        break;
      case "assign_preferred_model":
        actions.add("ai:assign");
        actions.add("ai:read");
        actions.add("ai:list");
        break;
      case "import_verified_asset":
        actions.add("links:import_data");
        actions.add("links:update");
        break;
      case "reuse_template_package":
        actions.add("visualtemplates:upload");
        actions.add("visualtemplates:read");
        actions.add("visualtemplates:list");
        break;
      default:
        break;
    }
  }
  return [...actions];
}
