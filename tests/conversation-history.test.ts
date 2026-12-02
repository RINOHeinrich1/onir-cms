import { describe, expect, it, vi } from "vitest";
import { NotFoundError } from "@/application/errors";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import {
  listConversationHistory,
  openConversationHistory,
} from "@/application/use-cases/chat/conversation-history";
import type { Conversation } from "@/domain/entities/chat";
import {
  CHAT_HISTORY_COOKIE,
  createChatHistorySession,
  verifyChatHistorySession,
} from "@/lib/chat-history-session";

vi.stubEnv("SESSION_SECRET", "conversation-history-test-secret");

const principal = {
  kind: "verified_visitor" as const,
  organizationId: "org-1",
  linkId: "link-1",
  email: "visiteur@example.com",
};

const conversation: Conversation = {
  id: "conv-1",
  organizationId: "org-1",
  linkId: "link-1",
  visitorNom: "Visiteur",
  visitorEmail: "visiteur@example.com",
  visitorContacts: [],
  prospectId: null,
  statut: "en_cours",
  lastMessageAt: null,
  consentementAt: null,
  confidentialiteId: null,
  interventionMode: "ai",
  assignedUserId: null,
  assignedOperatorName: null,
  lastOperatorUserId: null,
  lastOperatorName: null,
  humanTakeoverAt: null,
  lastVisitorMessageAt: null,
  lastOperatorMessageAt: null,
  createdAt: new Date(0).toISOString(),
};

function historyRepository() {
  return {
    listHistoryForVerifiedVisitor: vi.fn(async () => ({
      conversations: [
        {
          id: "conv-1",
          linkId: "link-1",
          assistantName: "Assistant",
          title: "Assistant",
          statut: "en_cours" as const,
          lastMessageAt: null,
          createdAt: new Date(0).toISOString(),
        },
      ],
      nextCursor: null,
    })),
    findByIdForVerifiedVisitor: vi.fn(async () => conversation),
    listMessages: vi.fn(async () => []),
  } as unknown as ConversationRepository;
}

describe("session d'historique OTP", () => {
  it("signe et vérifie une session liée au lien et à l'email", () => {
    const token = createChatHistorySession({
      organizationId: "org-1",
      linkId: "link-1",
      email: "Visiteur@Example.com",
      verifiedAt: new Date(0).toISOString(),
    });
    expect(verifyChatHistorySession(token)).toMatchObject({
      organizationId: "org-1",
      linkId: "link-1",
      email: "visiteur@example.com",
      verifiedAt: new Date(0).toISOString(),
    });
    expect(CHAT_HISTORY_COOKIE).toBe("onir_chat_history");
  });

  it("refuse une session altérée ou expirée", () => {
    const token = createChatHistorySession({
      organizationId: "org-1",
      linkId: "link-1",
      email: "visiteur@example.com",
      verifiedAt: new Date(0).toISOString(),
    });
    expect(verifyChatHistorySession(`${token}x`)).toBeNull();
    const expired = createChatHistorySession({
      organizationId: "org-1",
      linkId: "link-1",
      email: "visiteur@example.com",
      verifiedAt: new Date(0).toISOString(),
      ttlMs: -1,
    });
    expect(verifyChatHistorySession(expired)).toBeNull();
  });
});

describe("historique des conversations", () => {
  it("délègue la liste avec le principal et borne la pagination", async () => {
    const conversations = historyRepository();
    const page = await listConversationHistory({ conversations }, principal, { limit: 500 });
    expect(page.conversations).toHaveLength(1);
    expect(conversations.listHistoryForVerifiedVisitor).toHaveBeenCalledWith(
      "org-1",
      "link-1",
      "visiteur@example.com",
      null,
      50,
    );
  });

  it("ouvre une conversation autorisée avec ses messages", async () => {
    const conversations = historyRepository();
    const opened = await openConversationHistory({ conversations }, principal, "conv-1");
    expect(opened.conversation.id).toBe("conv-1");
    expect(conversations.listMessages).toHaveBeenCalledWith("org-1", "conv-1");
  });

  it("refuse une conversation hors du périmètre vérifié", async () => {
    const conversations = {
      findByIdForVerifiedVisitor: vi.fn(async () => null),
    } as unknown as ConversationRepository;
    await expect(
      openConversationHistory({ conversations }, principal, "conv-autre"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
