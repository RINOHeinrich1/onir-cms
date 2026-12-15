import { NotFoundError } from "@/application/errors";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type {
  ConversationHistoryPage,
  ConversationHistoryPrincipal,
  OpenedConversationHistory,
} from "@/domain/entities/conversation-history";

export type ConversationHistoryDependencies = {
  conversations: ConversationRepository;
};

/**
 * Liste l'historique autorisé pour le principal.
 * Le repository reçoit l'organisation, le lien et l'email vérifié : aucun
 * identifiant fourni par le client ne sert d'autorisation.
 */
export async function listConversationHistory(
  deps: ConversationHistoryDependencies,
  principal: ConversationHistoryPrincipal,
  input: { cursor?: string | null; limit?: number } = {},
): Promise<ConversationHistoryPage> {
  const requestedLimit = input.limit ?? 20;
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(50, Math.trunc(requestedLimit)))
    : 20;
  if (principal.kind === "app_user") {
    if (deps.conversations.listHistoryForAppUser === undefined) {
      return { conversations: [], nextCursor: null };
    }
    return deps.conversations.listHistoryForAppUser(
      principal.organizationId,
      principal.linkId,
      principal.appUserId,
      input.cursor ?? null,
      limit,
    );
  }
  return deps.conversations.listHistoryForVerifiedVisitor(
    principal.organizationId,
    principal.linkId,
    principal.email,
    input.cursor ?? null,
    limit,
  );
}

/** Ouvre une conversation uniquement si elle appartient au visiteur vérifié. */
export async function openConversationHistory(
  deps: ConversationHistoryDependencies,
  principal: ConversationHistoryPrincipal,
  conversationId: string,
): Promise<OpenedConversationHistory> {
  const conversation =
    principal.kind === "app_user"
      ? await (deps.conversations.findByIdForAppUser?.(
          principal.organizationId,
          principal.linkId,
          principal.appUserId,
          conversationId,
        ) ?? Promise.resolve(null))
      : await deps.conversations.findByIdForVerifiedVisitor(
          principal.organizationId,
          principal.linkId,
          principal.email,
          conversationId,
        );
  if (conversation === null) throw new NotFoundError("Conversation introuvable");
  const messages = await deps.conversations.listMessages(
    conversation.organizationId,
    conversation.id,
  );
  return { conversation, messages };
}
