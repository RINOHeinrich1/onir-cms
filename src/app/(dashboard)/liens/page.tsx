import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listAiProviders } from "@/application/use-cases/ai/manage-ai-providers";
import { listChatbotDrafts } from "@/application/use-cases/chatbot-drafts/manage-chatbot-drafts";
import { parseProjectOrientationFilter } from "@/application/use-cases/links/link-project-orientation";
import { linkListItems } from "@/application/use-cases/links/link-urls";
import { listChatLinks } from "@/application/use-cases/links/manage-chat-links";
import { attachCreatorLabels } from "@/application/use-cases/shared/creator-labels";
import { LinksTable } from "@/components/links/LinksTable";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { listChatbotObjectives } from "@/infrastructure/db/chatbot-config-repository";
import { pgChatbotDraftRepository } from "@/infrastructure/db/chatbot-draft-repository";
import { pgCreatorNameRepository } from "@/infrastructure/db/creator-name-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Mes projets",
};

/** US-LIENS-001 — génération et gestion des liens de prospection (admin/marketeur). */
export default async function LiensPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getSessionContext();
  if (context === null) {
    redirect("/login");
  }
  if (!actorCan(context.actor, "links:list")) {
    redirect("/dashboard");
  }

  const pool = getPool();
  const linkRepository = pgChatLinkRepository(pool);
  const orientationParam = (await searchParams).orientation;
  const orientationFilter = parseProjectOrientationFilter(
    Array.isArray(orientationParam) ? orientationParam[0] : orientationParam,
  );
  const canListAiProviders = actorCan(context.actor, "ai:list");
  const [rawLinks, drafts, aiProviders] = await Promise.all([
    listChatLinks(
      { links: linkRepository },
      context.actor,
      orientationFilter === null ? undefined : { projectOrientation: orientationFilter },
    ),
    listChatbotDrafts({ drafts: pgChatbotDraftRepository(pool) }, context.actor),
    canListAiProviders
      ? listAiProviders({ providers: pgAiProviderRepository(pool) }, context.actor)
      : Promise.resolve([]),
  ]);
  const descriptions =
    context.actor.organizationId === null
      ? new Map<string, string>()
      : await listChatbotObjectives(
          pool,
          context.actor.organizationId,
          rawLinks.map((link) => link.id),
        );
  const links = await linkListItems(linkRepository, rawLinks, descriptions);
  const [linksWithCreators, draftsWithCreators] = await Promise.all([
    attachCreatorLabels(links, pgCreatorNameRepository(pool)),
    attachCreatorLabels(drafts, pgCreatorNameRepository(pool)),
  ]);

  return (
    <section>
      <LinksTable
        canCreate={actorCan(context.actor, "links:create")}
        canUpdate={actorCan(context.actor, "links:update")}
        canRevoke={actorCan(context.actor, "links:revoke")}
        canListAiProviders={canListAiProviders}
        canUseChat={actorCan(context.actor, "chat:use")}
        canViewConversations={
          actorCan(context.actor, "conversations:list") &&
          actorCan(context.actor, "conversations:read")
        }
        canViewData={
          context.actor.organizationId !== null && actorCan(context.actor, "connaissances:list")
        }
        canViewUsers={actorCan(context.actor, "app_users:list")}
        canImport={
          context.actor.organizationId !== null &&
          actorCan(context.actor, "links:import") &&
          actorCan(context.actor, "links:create") &&
          actorCan(context.actor, "project:read") &&
          actorCan(context.actor, "project:write")
        }
        canExport={
          context.actor.organizationId !== null &&
          actorCan(context.actor, "links:export") &&
          actorCan(context.actor, "links:list") &&
          actorCan(context.actor, "fiches_collecte:read") &&
          actorCan(context.actor, "project:read")
        }
        initialLinks={linksWithCreators}
        initialDrafts={draftsWithCreators}
        initialOrientationFilter={orientationFilter}
        aiProviders={aiProviders.map((provider) => ({
          id: provider.id,
          label: provider.label,
          preset: provider.preset,
          defaultModel: provider.defaultModel,
        }))}
        nowIso={new Date().toISOString()}
      />
    </section>
  );
}
