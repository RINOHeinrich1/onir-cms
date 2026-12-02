import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { toPublicChatMessage } from "@/application/use-cases/attachments/attachment-dto";
import { startInternalConversation } from "@/application/use-cases/chat/start-conversation";
import { ChatWindow } from "@/components/chat/ChatWindow";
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
    const messages = await pgConversationRepository(pool).listMessages(
      conversation.organizationId,
      conversation.id,
    );
    return (
      <div className="assistant-internal-page">
        <header className="assistant-internal-header">
          <div>
            <span className="eyebrow">Assistant interne</span>
            <h1>{link.label}</h1>
          </div>
          <span className="badge badge-soft">Accès organisation</span>
        </header>
        <div className="assistant-internal-chat">
          <ChatWindow
            conversationId={conversation.id}
            initialMessages={messages.map((message) =>
              toPublicChatMessage(message, conversation.organizationId),
            )}
            readOnly={conversation.statut === "finalisee"}
          />
        </div>
      </div>
    );
  } catch {
    notFound();
  }
}
