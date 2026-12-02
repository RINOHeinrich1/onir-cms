import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { toPublicChatMessage } from "@/application/use-cases/attachments/attachment-dto";
import { startInternalConversation } from "@/application/use-cases/chat/start-conversation";
import {
  buildLinkContext,
  type LinkTemplateDependencies,
  loadTemplateSpec,
  toContractMessages,
} from "@/application/use-cases/visual-templates/link-template";
import { ChatWindow } from "@/components/chat/ChatWindow";
import { InternalAssistantFrame } from "@/components/chat/InternalAssistantFrame";
import { TemplateHost } from "@/components/templates/TemplateHost";
import { TemplateLoader } from "@/components/templates/TemplateLoader";
import { channelsForLink } from "@/domain/entities/chat";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationFicheInstanceRepository } from "@/infrastructure/db/conversation-fiche-instance-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgInternalChatAccessRepository } from "@/infrastructure/db/internal-chat-access-repository";
import { pgMediaRepository } from "@/infrastructure/db/media-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgProspectRepository } from "@/infrastructure/db/prospect-repository";
import { pgUserRepository } from "@/infrastructure/db/user-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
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
    const channel = {
      ...channelsForLink(link).page,
      enabled: true,
      identificationMode: "internal" as const,
    };
    const templateDeps: LinkTemplateDependencies = {
      visualTemplates: pgVisualTemplateRepository(pool),
      medias: pgMediaRepository(pool),
      configs: pgChatbotConfigRepository(pool),
    };
    const spec = await loadTemplateSpec(templateDeps, link, "page", channel);
    const contract = toContractMessages(messages, conversation.organizationId);
    const templateContext =
      spec === null
        ? null
        : await buildLinkContext(templateDeps, link, spec, {
            phase: "chat",
            messages: contract,
            consent: null,
            surface: "page",
            channel,
          });
    const templateBaseContext =
      templateContext === null
        ? null
        : {
            ...templateContext,
            state: {
              ...templateContext.state,
              status: conversation.statut,
              activeConversationId: conversation.id,
            },
          };
    return (
      <InternalAssistantFrame
        linkId={linkId}
        label={link.label || "Assistant interne"}
        conversations={internalConversations}
        activeConversationId={conversation.id}
        showOwner={isAdmin}
      >
        {spec !== null && templateBaseContext !== null ? (
          <>
            <TemplateLoader />
            <TemplateHost
              token=""
              template={spec}
              baseContext={templateBaseContext}
              conversationId={conversation.id}
              initialMessages={contract}
            />
          </>
        ) : (
          <ChatWindow
            conversationId={conversation.id}
            initialMessages={messages.map((message) =>
              toPublicChatMessage(message, conversation.organizationId),
            )}
            readOnly={conversation.statut === "finalisee"}
          />
        )}
      </InternalAssistantFrame>
    );
  } catch {
    notFound();
  }
}
