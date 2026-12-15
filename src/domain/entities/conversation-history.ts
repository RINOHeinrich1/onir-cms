import type { ChatMessage, Conversation, StatutConversation } from "@/domain/entities/chat";

/** Résumé d'une conversation pour l'historique, sans charger les messages. */
export type ConversationHistorySummary = {
  id: string;
  linkId: string;
  /** Libellé de l'assistant au moment de la lecture. */
  assistantName: string;
  title: string;
  statut: StatutConversation;
  lastMessageAt: string | null;
  createdAt: string;
};

export type ConversationHistoryPage = {
  conversations: ConversationHistorySummary[];
  /** Curseur opaque de la page suivante ; null si fin de liste. */
  nextCursor: string | null;
};

/**
 * Principal autorisé à lire un historique.
 * Le visiteur OTP est rattaché à un lien + email vérifié ; un futur principal
 * interne utilisera la session ONIR-CMS.
 */
export type VerifiedVisitorHistoryPrincipal = {
  kind: "verified_visitor";
  organizationId: string;
  linkId: string;
  email: string;
};

export type AppUserHistoryPrincipal = {
  kind: "app_user";
  organizationId: string;
  linkId: string;
  appUserId: string;
};

export type ConversationHistoryPrincipal =
  | VerifiedVisitorHistoryPrincipal
  | AppUserHistoryPrincipal;

/** Conversation ouverte depuis l'historique, avec ses messages. */
export type OpenedConversationHistory = {
  conversation: Conversation;
  messages: ChatMessage[];
};
