import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { ForbiddenError } from "@/application/errors";
import { startInternalConversation } from "@/application/use-cases/chat/start-conversation";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationFicheInstanceRepository } from "@/infrastructure/db/conversation-fiche-instance-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgInternalChatAccessRepository } from "@/infrastructure/db/internal-chat-access-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { pgProspectRepository } from "@/infrastructure/db/prospect-repository";
import { pgUserRepository } from "@/infrastructure/db/user-repository";
import { addMembership, makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let organizationId: string;
let grantedUserId: string;
let otherUserId: string;
let adminId: string;
let linkId: string;

beforeAll(async () => {
  pool = await setupDb();
});

beforeEach(async () => {
  await pool.query("DELETE FROM conversations");
  await pool.query("DELETE FROM chat_links");
  organizationId = await makeOrganization(pool, `Org interne ${randomUUID()}`);
  grantedUserId = await makeUser(pool, `granted-${randomUUID()}@example.com`);
  otherUserId = await makeUser(pool, `other-${randomUUID()}@example.com`);
  adminId = await makeUser(pool, `admin-${randomUUID()}@example.com`);
  await addMembership(pool, organizationId, grantedUserId, "utilisateur_assistant");
  await addMembership(pool, organizationId, otherUserId, "utilisateur_assistant");
  await addMembership(pool, organizationId, adminId, "admin");
  const link = await pgChatLinkRepository(pool).create(organizationId, {
    tokenHash: `internal-${randomUUID()}`,
    tokenEnc: "enc",
    label: "Assistant interne test",
    type: "standard",
    surface: "page",
    identificationMode: "internal",
    prospectId: null,
    createdBy: adminId,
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
  await pgInternalChatAccessRepository(pool).replace(
    organizationId,
    linkId,
    [grantedUserId],
    adminId,
  );
});

afterAll(async () => {
  await pool.end();
});

function actor(userId: string, role: "admin" | "utilisateur_assistant"): Actor {
  return { id: userId, role, organizationId, isSuperAdmin: false };
}

function deps() {
  return {
    organizations: pgOrganizationRepository(pool),
    links: pgChatLinkRepository(pool),
    conversations: pgConversationRepository(pool),
    prospects: pgProspectRepository(pool),
    configs: pgChatbotConfigRepository(pool),
    ficheInstances: pgConversationFicheInstanceRepository(pool),
    users: pgUserRepository(pool),
    internalAccess: pgInternalChatAccessRepository(pool),
  };
}

describe("assistants internes", () => {
  it("ouvre et reprend la conversation d'un utilisateur nommé", async () => {
    const first = await startInternalConversation(
      deps(),
      actor(grantedUserId, "utilisateur_assistant"),
      linkId,
    );
    expect(first.conversation.accessMode).toBe("internal");
    expect(first.conversation.internalUserId).toBe(grantedUserId);
    const second = await startInternalConversation(
      deps(),
      actor(grantedUserId, "utilisateur_assistant"),
      linkId,
    );
    expect(second.resumed).toBe(true);
    expect(second.conversation.id).toBe(first.conversation.id);
  });

  it("refuse un utilisateur non sélectionné", async () => {
    await expect(
      startInternalConversation(deps(), actor(otherUserId, "utilisateur_assistant"), linkId),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("autorise l'administrateur sans grant nominatif", async () => {
    const opened = await startInternalConversation(deps(), actor(adminId, "admin"), linkId);
    expect(opened.conversation.internalUserId).toBe(adminId);
  });
});
