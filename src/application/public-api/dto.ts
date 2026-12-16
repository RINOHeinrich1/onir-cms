import type { ConversationSummary } from "@/application/ports/conversation-repository";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import { buildWidgetSnippet, widgetEmbedUrl } from "@/application/use-cases/links/widget-code";
import {
  toWebhookDeliveryDto,
  toWebhookEndpointAdminDto,
} from "@/application/use-cases/webhooks/webhook-dto";
import type { AppUser } from "@/domain/entities/app-user";
import {
  type ChatLink,
  type ChatMessage,
  type Conversation,
  channelsForLink,
} from "@/domain/entities/chat";
import type { Fiche } from "@/domain/entities/fiche";
import type { WebhookDelivery, WebhookEndpoint } from "@/domain/entities/webhook";

export type FicheDto = ReturnType<typeof ficheDto>;
export type AppUserDto = ReturnType<typeof appUserDto>;
export type ConversationSummaryDto = ReturnType<typeof conversationSummaryDto>;
export type ConversationDto = ReturnType<typeof conversationDto>;
export type MessageDto = ReturnType<typeof messageDto>;
export type ChatbotDto = ReturnType<typeof chatbotDto>;

export function ficheDto(fiche: Fiche) {
  return {
    id: fiche.id,
    createdAt: fiche.createdAt,
    appUserId: fiche.appUserId,
    conversationId: fiche.conversationId,
    archived: fiche.archivee,
    data: fiche.data,
  };
}

export function appUserDto(appUser: AppUser) {
  return {
    id: appUser.id,
    nom: appUser.nom,
    prenom: appUser.prenom,
    nature: appUser.nature,
    email: appUser.email,
    activite: appUser.activite,
    fonction: appUser.fonction,
    detail: appUser.detail,
    origine: appUser.origine,
    chatbotId: appUser.lienId,
    chatbotLabel: appUser.lienLabel,
    contactMissing: appUser.contactMissing,
    createdAt: appUser.createdAt,
    updatedAt: appUser.updatedAt,
  };
}

export function conversationSummaryDto(conversation: ConversationSummary) {
  return {
    id: conversation.id,
    chatbotId: conversation.linkId,
    chatbotLabel: conversation.linkLabel,
    chatbotType: conversation.linkType,
    appUserId: conversation.appUserId,
    visitor: {
      nom: conversation.visitorNom,
      email: conversation.visitorEmail,
    },
    status: conversation.statut,
    messageCount: conversation.messageCount,
    lastMessageAt: conversation.lastMessageAt,
    archived: conversation.archivee,
    createdAt: conversation.createdAt,
  };
}

export function conversationDto(conversation: Conversation) {
  return {
    id: conversation.id,
    chatbotId: conversation.linkId,
    appUserId: conversation.appUserId,
    visitor: {
      nom: conversation.visitorNom,
      email: conversation.visitorEmail,
      contacts: conversation.visitorContacts,
    },
    status: conversation.statut,
    lastMessageAt: conversation.lastMessageAt,
    consentementAt: conversation.consentementAt,
    confidentialiteId: conversation.confidentialiteId,
    channel: conversation.channel ?? "page",
    createdAt: conversation.createdAt,
  };
}

export function messageDto(message: ChatMessage) {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    medias: message.medias,
    ...conversationSourcePayload(message.blocks),
    attachments: message.attachments,
    createdAt: message.createdAt,
  };
}

export function chatbotDto(link: ChatLink & { url: string | null }) {
  const channels = channelsForLink(link);
  const widgetEnabled = channels.widget.enabled;
  const token = link.url?.split("/").filter(Boolean).at(-1) ?? "";
  return {
    id: link.id,
    label: link.label,
    type: link.type,
    active: link.actif,
    expiresAt: link.expiresAt,
    appUserId: link.appUserId,
    sources: link.sources,
    channels: {
      page: {
        enabled: channels.page.enabled,
        identificationMode: channels.page.identificationMode,
        publicUrl: channels.page.enabled ? link.url : null,
      },
      widget: {
        enabled: channels.widget.enabled,
        identificationMode: channels.widget.identificationMode,
        position: channels.widget.widgetConfig.position ?? null,
        embedUrl: widgetEnabled && token !== "" ? widgetEmbedUrl(token) : null,
        snippet:
          widgetEnabled && token !== ""
            ? buildWidgetSnippet(token, channels.widget.widgetConfig.position ?? "bottom-right")
            : null,
      },
    },
    ai: { providerId: link.aiProviderId, model: link.aiModel },
    visitCount: link.visitCount,
    lastVisitAt: link.lastVisitAt,
    createdAt: link.createdAt,
  };
}

export function webhookEndpointDto(endpoint: WebhookEndpoint) {
  return toWebhookEndpointAdminDto(endpoint);
}

export function webhookDeliveryDto(delivery: WebhookDelivery) {
  return toWebhookDeliveryDto(delivery);
}
