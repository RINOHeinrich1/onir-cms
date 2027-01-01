import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { ProjectCreationWizard } from "@/components/project-creation/ProjectCreationWizard";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Créer mon projet avec l'IA" };

export default async function NewProjectAiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (
    !actorCan(context.actor, "links:create") ||
    !actorCan(context.actor, "project:read") ||
    !actorCan(context.actor, "project:write")
  )
    redirect("/liens");
  const params = await searchParams;
  const raw = params.parcours;
  const initialFlowId = typeof raw === "string" && raw.length > 0 ? raw : null;
  return <ProjectCreationWizard guided={params.mode !== "classic"} initialFlowId={initialFlowId} />;
}
