import { NotFoundError } from "@/application/errors";
import type { Conversation } from "@/domain/entities/chat";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

/**
 * Garde commune des APIs chat.
 * Les conversations publiques gardent leur capacité UUID historique ; les
 * conversations internes exigent une session ONIR-CMS, la bonne organisation
 * et le propriétaire (ou un administrateur).
 */
export async function requireConversationAccess(conversationId: string): Promise<Conversation> {
  const conversation = await pgConversationRepository(getPool()).findByIdPublic(conversationId);
  if (conversation === null) throw new NotFoundError("Conversation introuvable");
  if (conversation.accessMode !== "internal") return conversation;

  const session = await getSessionContext();
  if (
    session === null ||
    session.actor.organizationId !== conversation.organizationId ||
    session.actor.organizationSuspended === true
  ) {
    throw new NotFoundError("Conversation introuvable");
  }
  const isAdmin = session.actor.isSuperAdmin || session.actor.role === "admin";
  if (!isAdmin && conversation.internalUserId !== session.actor.id) {
    throw new NotFoundError("Conversation introuvable");
  }
  return conversation;
}
