import { describe, expect, it } from "vitest";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import { getAppUser360 } from "@/application/use-cases/app-users/get-app-user-360";
import type { AppUser } from "@/domain/entities/app-user";
import type { ChatLink, Conversation } from "@/domain/entities/chat";
import type { Fiche } from "@/domain/entities/fiche";

const ACTOR = {
  id: "u1",
  role: "marketeur",
  organizationId: "org-1",
  isSuperAdmin: false,
} as const;

const APP_USER: AppUser = {
  id: "p1",
  organizationId: "org-1",
  nom: "Rakoto",
  prenom: "Jean",
  nature: "physique",
  email: "jean@exemple.mg",
  activite: "Commerce",
  fonction: "Gérant",
  detail: "téléphone : +261340000000",
  origine: "saisie",
  lienId: null,
  lienLabel: null,
  contactMissing: false,
  createdBy: null,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

function conversation(id: string, contacts: { type: string; valeur: string }[]): Conversation {
  return {
    id,
    organizationId: "org-1",
    linkId: "l1",
    visitorNom: "Jean Rakoto",
    visitorEmail: "jean@exemple.mg",
    visitorContacts: contacts,
    appUserId: null,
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

function deps() {
  const appUsers: AppUserRepository = {
    findById: async (_organizationId, id) => (id === "p1" ? APP_USER : null),
    findByEmail: async () => APP_USER,
    list: async () => [APP_USER],
    listLinkLabels: async () => [],
    create: async () => APP_USER,
    update: async () => APP_USER,
    delete: async () => true,
  };
  const fiches: FicheRepository = {
    findById: async () => null,
    listByConversation: async () => [],
    setArchivee: async () => null,
    setQualificationStatus: async () => null,
    update: async () => null,
    create: async () => ({}) as Fiche,
    list: async () => [
      {
        id: "f1",
        organizationId: "org-1",
        conversationId: "c-from-fiche",
        appUserId: "p1",
        createdBy: null,
        definition: {
          key: "maison",
          label: "Maison",
          description: "",
          systemPrompt: "x",
          fields: [],
          renderTemplate: "",
        },
        data: {},
        archivee: false,
        createdAt: new Date(0).toISOString(),
      } as Fiche,
      {
        id: "f2",
        organizationId: "org-1",
        conversationId: null,
        appUserId: "autre",
        createdBy: null,
        definition: null,
        data: {},
        archivee: false,
        createdAt: new Date(0).toISOString(),
      } as Fiche,
    ],
  };
  const links: ChatLinkRepository = {
    findById: async () => null,
    findByTokenHash: async () => null,
    list: async () =>
      [
        { id: "l1", type: "specifique", appUserId: "p1" },
        { id: "l2", type: "specifique", appUserId: "autre" },
      ] as ChatLink[],
    create: async () => ({}) as ChatLink,
    recordVisit: async () => undefined,
    getTokenEnc: async () => null,
    setLinkToken: async () => null,
    updateDetails: async () => null,
    delete: async () => true,
  };
  const conversations: ConversationRepository = {
    findById: async (_organizationId, id) =>
      id === "c-from-fiche"
        ? conversation("c-from-fiche", [{ type: "whatsapp", valeur: "wa-1" }])
        : null,
    findByIdPublic: async (id) => (id === "c-from-fiche" ? conversation("c-from-fiche", []) : null),
    create: async () => conversation("c1", []),
    appendMessage: async () => {
      throw new Error("non utilisé");
    },
    appendOperatorMessage: async () => null,
    takeOverConversation: async () => null,
    releaseConversation: async () => null,
    listMessagesAfter: async () => [],
    findMessage: async () => null,
    setMessageMedias: async () => null,
    findOpenByLinkAndAppUser: async () => null,
    listHistoryForVerifiedVisitor: async () => ({ conversations: [], nextCursor: null }),
    findByIdForVerifiedVisitor: async () => null,
    findOpenByLinkAndInternalUser: async () => null,
    findByIdForInternalUser: async () => null,
    listInternalConversations: async () => [],
    listWithDetails: async () => [],
    countByStatut: async () => ({ enCours: 0, finalisees: 0 }),
    markFinalisee: async () => undefined,
    setArchivee: async () => true,
    listMessages: async () => [],
    listByLink: async (_organizationId, linkId) =>
      linkId === "l1"
        ? [conversation("c-link", [{ type: "téléphone", valeur: "+261340000001" }])]
        : [],
  };
  return { appUsers, fiches, links, conversations };
}

describe("getAppUser360", () => {
  it("consolide identité, contacts, conversations et fiches de l’utilisateur", async () => {
    const result = await getAppUser360(deps(), ACTOR, "p1");
    expect(result.appUser.id).toBe("p1");
    expect(result.fiches).toEqual([
      { id: "f1", label: "Maison", createdAt: new Date(0).toISOString() },
    ]);
    expect(result.conversations.map((c) => c.id).sort()).toEqual(["c-from-fiche", "c-link"]);
    expect(result.contacts).toEqual([
      { type: "email", valeur: "jean@exemple.mg", source: "appUser" },
      { type: "téléphone", valeur: "+261340000001", source: "conversation" },
      { type: "whatsapp", valeur: "wa-1", source: "conversation" },
    ]);
  });

  it("déduplique les contacts identiques", async () => {
    const base = deps();
    const withDuplicate: ConversationRepository = {
      ...base.conversations,
      findById: async () => null,
      listByLink: async (_organizationId, _linkId) => [
        conversation("c-link", [{ type: "email", valeur: "JEAN@exemple.mg" }]),
      ],
    };
    const result = await getAppUser360({ ...base, conversations: withDuplicate }, ACTOR, "p1");
    expect(result.contacts).toHaveLength(1);
  });

  it("échoue sur appUser introuvable", async () => {
    await expect(getAppUser360(deps(), ACTOR, "inconnu")).rejects.toThrow(/introuvable/);
  });
});
