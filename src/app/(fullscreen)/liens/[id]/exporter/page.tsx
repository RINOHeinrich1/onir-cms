import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { BundleExportPage } from "@/components/links/BundleExportPage";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export default async function ExporterPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await getSessionContext();
  if (!context) redirect("/login");
  const actor = context.actor;
  if (
    !actor.organizationId ||
    !actorCan(actor, "links:export") ||
    !actorCan(actor, "links:list") ||
    !actorCan(actor, "fiches_collecte:read") ||
    !actorCan(actor, "project:read")
  )
    redirect("/liens");
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const link = await pgChatLinkRepository(getPool()).findById(actor.organizationId, id);
  if (!link) notFound();
  return (
    <BundleExportPage
      linkId={link.id}
      label={link.label}
      canExportData={actorCan(actor, "links:export_data")}
      canExportAi={actorCan(actor, "ai:read")}
      canExportWebhooks={actorCan(actor, "webhooks:read") && actorCan(actor, "webhooks:update")}
      canExportAssets={actorCan(actor, "links:update")}
      canExportTemplates={actorCan(actor, "visualtemplates:read")}
    />
  );
}
