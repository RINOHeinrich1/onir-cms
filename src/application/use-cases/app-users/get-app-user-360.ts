import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError } from "@/application/errors";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { AppUser } from "@/domain/entities/app-user";
import type { Conversation } from "@/domain/entities/chat";

export type AppUser360Dependencies = {
  appUsers: AppUserRepository;
  fiches: FicheRepository;
  links: ChatLinkRepository;
  conversations: ConversationRepository;
};

/** Contact consolidé du client, avec sa provenance. */
export type AppUser360Contact = {
  type: string;
  valeur: string;
  source: "appUser" | "conversation";
};

export type AppUser360Conversation = {
  id: string;
  createdAt: string;
  nom: string;
  email: string;
  contacts: { type: string; valeur: string }[];
};

/** Résumé de fiche exposé dans la vue 360 (label de définition + date). */
export type AppUser360Fiche = {
  id: string;
  label: string;
  createdAt: string;
};

/** Vue « 360 » d'un client : identité, contacts, conversations, fiches. */
export type AppUser360 = {
  appUser: AppUser;
  contacts: AppUser360Contact[];
  conversations: AppUser360Conversation[];
  fiches: AppUser360Fiche[];
};

/**
 * Fiche 360 d’un utilisateur : rassemble son identité, **tous ses contacts**
 * (identité + moyens collectés en conversation), ses conversations et ses
 * fiches de prospection. Les conversations sont retrouvées par deux chemins : les
 * liens spécifiques de l’utilisateur, et les fiches qui portent une conversation.
 */
export async function getAppUser360(
  deps: AppUser360Dependencies,
  actor: Actor,
  appUserId: string,
): Promise<AppUser360> {
  assertCan(actor, "app_users:read");

  const organizationId = organizationOf(actor);
  const appUser = await deps.appUsers.findById(organizationId, appUserId);
  if (appUser === null) {
    throw new NotFoundError("Utilisateur introuvable");
  }

  const fiches = (await deps.fiches.list(organizationId, "toutes")).filter(
    (fiche) => fiche.appUserId === appUser.id,
  );

  const appUserLinks = (await deps.links.list(organizationId)).filter(
    (link) => link.appUserId === appUser.id,
  );
  const byLink = await Promise.all(
    appUserLinks.map((link) => deps.conversations.listByLink(organizationId, link.id)),
  );
  const byFiche = await Promise.all(
    fiches
      .map((fiche) => fiche.conversationId)
      .filter((id): id is string => id !== null)
      .map((id) => deps.conversations.findById(organizationId, id)),
  );

  const conversations: Conversation[] = [];
  const seen = new Set<string>();
  for (const conversation of [...byLink.flat(), ...byFiche]) {
    if (conversation === null || seen.has(conversation.id)) continue;
    seen.add(conversation.id);
    conversations.push(conversation);
  }
  conversations.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Contacts consolidés : email de l’utilisateur + moyens collectés en conversation.
  const contacts: AppUser360Contact[] = [
    { type: "email", valeur: appUser.email, source: "appUser" },
  ];
  const seenContacts = new Set([`email:${appUser.email.trim().toLowerCase()}`]);
  for (const conversation of conversations) {
    for (const entry of conversation.visitorContacts) {
      const key = `${entry.type}:${entry.valeur.trim().toLowerCase()}`;
      if (seenContacts.has(key)) continue;
      seenContacts.add(key);
      contacts.push({ type: entry.type, valeur: entry.valeur, source: "conversation" });
    }
  }

  return {
    appUser,
    contacts,
    conversations: conversations.map((conversation) => ({
      id: conversation.id,
      createdAt: conversation.createdAt,
      nom: conversation.visitorNom,
      email: conversation.visitorEmail,
      contacts: conversation.visitorContacts,
    })),
    fiches: fiches.map((fiche) => ({
      id: fiche.id,
      label: fiche.definition?.label ?? fiche.ficheKey ?? "Fiche",
      createdAt: fiche.createdAt,
    })),
  };
}
