import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let organizationId: string;
let linkId: string;

beforeAll(async () => {
  pool = await setupDb();
});

beforeEach(async () => {
  await pool.query("DELETE FROM conversations");
  await pool.query("DELETE FROM chat_links");
  organizationId = await makeOrganization(pool, `Org historique ${randomUUID()}`);
  const link = await pgChatLinkRepository(pool).create(organizationId, {
    tokenHash: `history-${Math.random().toString(16).slice(2)}`,
    tokenEnc: "enc",
    label: "Assistant historique",
    type: "standard",
    surface: "page",
    identificationMode: "otp",
    prospectId: null,
    createdBy: null,
    expiresAt: null,
    sources: { connaissances: true, phototheque: true, lien: true },
    confidentialiteId: null,
    userStateEnabled: false,
    visualTemplateId: null,
    visualTemplateVersion: null,
    visualTemplateConfig: {},
    visualTemplateParams: {},
    widgetConfig: {},
  });
  linkId = link.id;
});

afterAll(async () => {
  await pool.end();
});

async function createConversation(input: {
  email: string;
  verified: boolean;
  lastMessageAt: string | null;
  statut?: "en_cours" | "finalisee";
}) {
  const conversations = pgConversationRepository(pool);
  const conversation = await conversations.create(organizationId, {
    linkId,
    visitorNom: "",
    visitorEmail: input.email,
    visitorContacts: [],
    prospectId: null,
    consentementAt: null,
    confidentialiteId: null,
    channel: "page",
  });
  if (input.verified) {
    await conversations.markEmailVerified?.(
      organizationId,
      conversation.id,
      new Date(0).toISOString(),
    );
  }
  await pool.query(
    `UPDATE conversations
        SET last_message_at = $1, statut = $2
      WHERE organization_id = $3 AND id = $4`,
    [input.lastMessageAt, input.statut ?? "en_cours", organizationId, conversation.id],
  );
  return conversation.id;
}

describe("historique PostgreSQL — visiteur OTP", () => {
  it("liste uniquement les conversations de l'email vérifié", async () => {
    const recent = await createConversation({
      email: "Visiteur@Example.com",
      verified: true,
      lastMessageAt: "2026-12-02T10:00:00.000Z",
    });
    await createConversation({
      email: "visiteur@example.com",
      verified: false,
      lastMessageAt: "2026-12-02T11:00:00.000Z",
    });
    await createConversation({
      email: "autre@example.com",
      verified: true,
      lastMessageAt: "2026-12-02T12:00:00.000Z",
    });

    const page = await pgConversationRepository(pool).listHistoryForVerifiedVisitor(
      organizationId,
      linkId,
      "visiteur@example.com",
      null,
      20,
    );
    expect(page.conversations.map((item) => item.id)).toEqual([recent]);
    expect(page.conversations[0]?.assistantName).toBe("Assistant historique");
  });

  it("pagine sans doublon et sans perte", async () => {
    const first = await createConversation({
      email: "visiteur@example.com",
      verified: true,
      lastMessageAt: "2026-12-02T12:00:00.000Z",
    });
    const second = await createConversation({
      email: "visiteur@example.com",
      verified: true,
      lastMessageAt: "2026-12-02T11:00:00.000Z",
    });
    const third = await createConversation({
      email: "visiteur@example.com",
      verified: true,
      lastMessageAt: "2026-12-02T10:00:00.000Z",
    });
    const repo = pgConversationRepository(pool);
    const page1 = await repo.listHistoryForVerifiedVisitor(
      organizationId,
      linkId,
      "visiteur@example.com",
      null,
      2,
    );
    expect(page1.conversations.map((item) => item.id)).toEqual([first, second]);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await repo.listHistoryForVerifiedVisitor(
      organizationId,
      linkId,
      "visiteur@example.com",
      page1.nextCursor,
      2,
    );
    expect(page2.conversations.map((item) => item.id)).toEqual([third]);
    expect(page2.nextCursor).toBeNull();
  });

  it("n'ouvre jamais une conversation d'un autre email", async () => {
    const target = await createConversation({
      email: "visiteur@example.com",
      verified: true,
      lastMessageAt: "2026-12-02T10:00:00.000Z",
    });
    const repo = pgConversationRepository(pool);
    expect(
      await repo.findByIdForVerifiedVisitor(organizationId, linkId, "autre@example.com", target),
    ).toBeNull();
    expect(
      await repo.findByIdForVerifiedVisitor(organizationId, linkId, "visiteur@example.com", target),
    ).not.toBeNull();
  });
});
