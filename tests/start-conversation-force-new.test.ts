import { describe, expect, it, vi } from "vitest";
import type { ChatLink, Conversation } from "@/domain/entities/chat";

const sessionState = vi.fn();
vi.mock("@/application/use-cases/app-users/app-user-auth", () => ({
  getAppUserSessionState: (...args: unknown[]) => sessionState(...args),
}));

import { startConversation } from "@/application/use-cases/chat/start-conversation";

const user = {
  id: "u-alice",
  organisationId: "org-1",
  nom: "Alice",
  prenom: "",
  email: "alice@test.local",
  nature: "physique",
};
function conversation(id: string): Conversation {
  return {
    id,
    organizationId: "org-1",
    linkId: "l1",
    visitorNom: "Alice",
    visitorEmail: "alice@test.local",
    visitorContacts: [],
    appUserId: "u-alice",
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
}
function link(over: Partial<ChatLink> = {}): ChatLink {
  return {
    id: "l1",
    organizationId: "org-1",
    label: "Test",
    type: "standard",
    surface: "page",
    identificationMode: "registered",
    appUserId: null,
    createdBy: null,
    actif: true,
    expiresAt: null,
    sources: { connaissances: true, phototheque: true, lien: true },
    confidentialiteId: null,
    userStateEnabled: false,
    visualTemplateId: null,
    visualTemplateVersion: null,
    visualTemplateConfig: {},
    visualTemplateParams: {},
    widgetConfig: {},
    aiProviderId: null,
    aiModel: null,
    visitCount: 0,
    lastVisitAt: null,
    createdAt: new Date(0).toISOString(),
    ...over,
  };
}
function setup(options: { existing: Conversation | null; link?: ChatLink }) {
  const create = vi.fn(async (_org: string, input: { channel?: string }) => ({
    ...conversation("new-conv"),
    channel: input.channel ?? "page",
  }));
  const conversations = {
    findOpenByLinkAndAppUser: vi.fn(async () => options.existing),
    create,
    listMessages: vi.fn(async () => []),
  } as never;
  const links = { findByTokenHash: vi.fn(async () => options.link ?? link()) } as never;
  const appUsers = { findByEmail: vi.fn(), create: vi.fn(), findById: vi.fn() } as never;
  const organizations = {
    findById: vi.fn(async () => ({
      id: "org-1",
      name: "Org",
      suspendedAt: null,
      createdBy: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    })),
  } as never;
  const deps = {
    organizations,
    links,
    conversations,
    appUsers,
    appUserAuth: {} as never,
    emailSettings: {} as never,
  };
  return {
    deps,
    create,
    findOpen: (conversations as { findOpenByLinkAndAppUser: ReturnType<typeof vi.fn> })
      .findOpenByLinkAndAppUser,
  };
}

describe("startConversation forceNew", () => {
  it("registered : reprend sans forceNew, crée avec forceNew", async () => {
    sessionState.mockResolvedValue({
      user,
      session: { id: "s1", organizationId: "org-1", linkId: "l1" },
      appUser: {
        id: "u-alice",
        organisationId: "org-1",
        nom: "Alice",
        prenom: "",
        email: "alice@test.local",
        nature: "physique",
      },
    });
    const a = setup({ existing: conversation("old") });
    const resumed = await startConversation(a.deps, {
      token: "t",
      appUserSessionToken: "s",
      consentement: true,
    });
    expect(resumed.resumed).toBe(true);
    expect(resumed.conversation.id).toBe("old");
    const b = setup({ existing: conversation("old") });
    const fresh = await startConversation(b.deps, {
      token: "t",
      appUserSessionToken: "s",
      consentement: true,
      forceNew: true,
    });
    expect(fresh.resumed).toBe(false);
    expect(fresh.conversation.id).toBe("new-conv");
    expect(b.findOpen).not.toHaveBeenCalled();
  });

  it("registered : refuse une session invalide", async () => {
    sessionState.mockResolvedValue(null);
    const d = setup({ existing: conversation("old") });
    await expect(
      startConversation(d.deps, {
        token: "t",
        appUserSessionToken: "bad",
        consentement: true,
        forceNew: true,
      }),
    ).rejects.toThrow(/Session utilisateur requise/);
    expect(d.create).not.toHaveBeenCalled();
  });

  it("otp : forceNew crée une nouvelle conversation avec identité vérifiée et respecte le consentement", async () => {
    const otpLink = link({ identificationMode: "otp", confidentialiteId: "conf-1" });
    const appUser = {
      ...user,
      id: "u-otp",
      organisationId: "org-1",
      nom: "Alice",
      prenom: "",
      nature: "physique",
      email: "alice@test.local",
    };
    const a = setup({ existing: conversation("old"), link: otpLink });
    const deps = {
      ...a.deps,
      appUsers: { findByEmail: vi.fn(async () => appUser), create: vi.fn() } as never,
      conversations: {
        findOpenByLinkAndAppUser: vi.fn(async () => conversation("old")),
        create: a.create,
        markEmailVerified: vi.fn(),
      } as never,
    };
    await expect(
      startConversation(deps, {
        token: "t",
        verifiedEmail: { email: "alice@test.local", verifiedAt: new Date().toISOString() },
        forceNew: true,
      }),
    ).rejects.toThrow(/politique de confidentialité|consentement/i);
    const fresh = await startConversation(deps, {
      token: "t",
      verifiedEmail: { email: "alice@test.local", verifiedAt: new Date().toISOString() },
      consentement: true,
      forceNew: true,
    });
    expect(fresh.resumed).toBe(false);
    expect(fresh.conversation.id).toBe("new-conv");
    expect(a.create).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({ appUserId: "u-otp", confidentialiteId: "conf-1" }),
    );
  });
});
