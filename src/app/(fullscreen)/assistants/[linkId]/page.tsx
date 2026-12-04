import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { startInternalConversation } from "@/application/use-cases/chat/start-conversation";
import { InternalAssistantFrame } from "@/components/chat/InternalAssistantFrame";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationFicheInstanceRepository } from "@/infrastructure/db/conversation-fiche-instance-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgInternalChatAccessRepository } from "@/infrastructure/db/internal-chat-access-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgProspectRepository } from "@/infrastructure/db/prospect-repository";
import { pgUserRepository } from "@/infrastructure/db/user-repository";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ linkId: string }>;
  searchParams: Promise<{ conversation?: string }>;
};

export default async function InternalAssistantPage({ params, searchParams }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "chat:use")) redirect("/dashboard");

  const { linkId } = await params;
  const { conversation: requestedConversationId } = await searchParams;
  const pool = getPool();
  const links = pgChatLinkRepository(pool);
  const link = await links.findById(context.actor.organizationId ?? "", linkId);
  if (link === null) notFound();

  try {
    const { conversation } = await startInternalConversation(
      {
        organizations: pgOrganizationRepository(pool),
        links,
        conversations: pgConversationRepository(pool),
        prospects: pgProspectRepository(pool),
        configs: pgChatbotConfigRepository(pool),
        ficheInstances: pgConversationFicheInstanceRepository(pool),
        users: pgUserRepository(pool),
        internalAccess: pgInternalChatAccessRepository(pool),
      },
      context.actor,
      linkId,
      requestedConversationId,
    );
    const isAdmin = context.actor.isSuperAdmin || context.actor.role === "admin";
    const internalConversations = (
      await pgConversationRepository(pool).listInternalConversations(
        conversation.organizationId,
        isAdmin ? null : context.actor.id,
      )
    )
      .filter((item) => item.linkId === linkId)
      .map((item) => ({
        id: item.id,
        statut: item.statut,
        lastMessageAt: item.lastMessageAt,
        createdAt: item.createdAt,
        ownerName: item.visitorNom || item.visitorEmail || "Utilisateur",
      }));

    return (
      <InternalAssistantFrame
        iframeSrc={`/embed/assistant/${linkId}?conversation=${conversation.id}`}
        linkId={linkId}
        title={link.label || "Assistant interne"}
        conversations={internalConversations}
        activeConversationId={conversation.id}
        showOwner={isAdmin}
      />
    );
  } catch {
    notFound();
  }
}
