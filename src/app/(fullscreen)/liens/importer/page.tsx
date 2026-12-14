import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { BundleImportPage } from "@/components/links/BundleImportPage";
import { getSessionContext } from "@/infrastructure/session/current-user";

export default async function ImporterPage() {
  const context = await getSessionContext();
  if (!context) redirect("/login");
  const actor = context.actor;
  if (
    !actor.organizationId ||
    !actorCan(actor, "links:import") ||
    !actorCan(actor, "links:create") ||
    !actorCan(actor, "project:read") ||
    !actorCan(actor, "project:write")
  )
    redirect("/liens");
  return <BundleImportPage canImportData={actorCan(actor, "links:import_data")} />;
}
