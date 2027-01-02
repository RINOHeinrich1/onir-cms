import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ForbiddenError, NotFoundError, ValidationError } from "@/application/errors";
import type { AppUserAuthRepository } from "@/application/ports/app-user-auth-repository";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ConversationFicheInstanceRepository } from "@/application/ports/conversation-fiche-instance-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { EmailSettingsRepository } from "@/application/ports/email-settings-repository";
import type { InternalChatAccessRepository } from "@/application/ports/internal-chat-access-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import { toPublicUser, type UserRepository } from "@/application/ports/user-repository";
import { getAppUserSessionState } from "@/application/use-cases/app-users/app-user-auth";
import { assertChatLinkAvailable } from "@/application/use-cases/chat/chat-link-quota";
import { resolveCurrentConfig } from "@/application/use-cases/chat/chatbot-config-runtime";
import { ensureMonoFicheInstance } from "@/application/use-cases/chat/fiche-instances";
import type { AppUser } from "@/domain/entities/app-user";
import {
  type ChatLinkSurface,
  type Conversation,
  channelsForLink,
  isContactType,
  resolveLinkAiEnabled,
  type VisitorContact,
} from "@/domain/entities/chat";
import { displayUserName } from "@/domain/entities/user";
import { hashLinkToken } from "@/domain/link-token";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type StartConversationDependencies = {
  organizations: OrganizationRepository;
  links: ChatLinkRepository;
  conversations: ConversationRepository;
  appUsers: AppUserRepository;
  /** Configuration chatbot autonome (ADR-0049) ; absent = legacy. */
  configs?: ChatbotConfigRepository;
  ficheInstances?: ConversationFicheInstanceRepository;
  appUserAuth?: AppUserAuthRepository;
  emailSettings?: EmailSettingsRepository;
};

export type VisitorIdentity = {
  nom: string;
  email: string;
  contacts: VisitorContact[];
};

/** Valide les contacts complémentaires (téléphone, whatsapp, site web, autre). */
function parseContacts(value: unknown): VisitorContact[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5) {
    throw new ValidationError("Contacts complémentaires invalides (5 maximum)");
  }
  const contacts: VisitorContact[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ValidationError("Contacts complémentaires invalides");
    }
    const record = entry as Record<string, unknown>;
    const type = typeof record.type === "string" ? record.type : "";
    const valeur = typeof record.valeur === "string" ? record.valeur.trim() : "";
    if (!isContactType(type) || valeur === "" || valeur.length > 200) {
      throw new ValidationError("Contacts complémentaires invalides");
    }
    contacts.push({ type, valeur });
  }
  return contacts;
}

/**
 * Trouve (par email, dans l'organisation du lien) ou crée l’utilisateur du
 * visiteur. Aucune lecture inter-organisations.
 */
async function findOrCreateVisitorAppUser(
  appUsers: AppUserRepository,
  organizationId: string,
  visitor: { nom: string; email: string; contacts: VisitorContact[] },
  linkId: string,
): Promise<AppUser> {
  const existing = await appUsers.findByEmail(organizationId, linkId, visitor.email);
  if (existing !== null) return existing;

  const nom = visitor.nom.trim();
  const detail = visitor.contacts.map((entry) => `${entry.type} : ${entry.valeur}`).join(" ; ");

  return appUsers.create(organizationId, {
    nom: nom === "" ? visitor.email : nom,
    prenom: "",
    nature: "physique",
    email: visitor.email,
    activite: "",
    fonction: "",
    detail,
    createdBy: null,
    origine: "libre",
    lienId: linkId,
  });
}

export type StartedConversation = {
  conversation: Conversation;
  /** Utilisateur rattaché (lien spécifique, ou utilisateur du visiteur). */
  appUser: AppUser | null;
  /** Vrai si une conversation existante a été reprise (même lien + appUser). */
  resumed: boolean;
};

/**
 * Branche la conversation sur la configuration courante du lien (ADR-0049).
 * Les configurations mono-fiche activent immédiatement leur première fiche.
 */
async function prepareChatbotConfig(
  deps: StartConversationDependencies,
  link: { organizationId: string; currentConfigId?: string | null; id: string },
  conversation: Conversation,
): Promise<void> {
  if (deps.configs === undefined) return;
  const config = await resolveCurrentConfig(deps.configs, link.organizationId, link);
  if (config === null) return;
  let activeInstanceId: string | null = null;
  if (config.fiches.length === 1 && deps.ficheInstances !== undefined) {
    const instance = await ensureMonoFicheInstance(
      deps.ficheInstances,
      config,
      conversation.id,
      link.organizationId,
    );
    activeInstanceId = instance?.id ?? null;
  }
  await deps.conversations.setConfig?.(
    link.organizationId,
    conversation.id,
    config.id,
    activeInstanceId,
  );
}

/**
 * US-LIENS-001 / US-CONVERS-001 — démarrage d'une conversation depuis un
 * jeton de lien. Le token porte l'organisation (ADR-0025 §10) ; une
 * organisation suspendue renvoie 404.
 */
export async function startConversation(
  deps: StartConversationDependencies,
  input: {
    token: string;
    visitor?: unknown;
    consentement?: unknown;
    channel?: ChatLinkSurface;
    /** Identité déjà vérifiée par OTP email (ADR-0099), jamais fournie par le client public. */
    verifiedEmail?: { email: string; verifiedAt: string };
    /** Jeton de session app_user (cookie ou Bearer), pour le mode `registered`. */
    appUserSessionToken?: string | null;
    /** Démarre une conversation neuve sans reprendre une conversation ouverte. */
    forceNew?: boolean;
  },
): Promise<StartedConversation> {
  if (typeof input.token !== "string" || input.token.trim() === "") {
    throw new ValidationError("Lien invalide");
  }

  const link = await deps.links.findByTokenHash(hashLinkToken(input.token.trim()));
  if (link === null || !link.actif) {
    throw new NotFoundError("Lien invalide ou révoqué");
  }
  if (!resolveLinkAiEnabled(link)) {
    throw new ValidationError("Fonctionnalités IA désactivées pour ce projet");
  }
  if (link.expiresAt !== null && new Date(link.expiresAt).getTime() <= Date.now()) {
    throw new ValidationError("Lien expiré");
  }

  const channelKind = input.channel ?? link.surface;
  const channel = channelsForLink(link)[channelKind];
  if (!channel.enabled) {
    throw new NotFoundError("Canal de diffusion désactivé");
  }
  if (channel.identificationMode === "internal") {
    throw new NotFoundError("Lien interne : accès backoffice requis");
  }
  const organizationId = link.organizationId;
  const organization = await deps.organizations.findById(organizationId);
  if (organization === null || organization.suspendedAt !== null) {
    throw new NotFoundError("Lien invalide ou révoqué");
  }
  assertChatLinkAvailable(link);

  if (link.type === "standard" && channel.identificationMode === "anonymous") {
    const consentementRequis = channel.confidentialiteId !== null;
    const consentement = input.consentement === true;
    if (consentementRequis && !consentement) {
      throw new ValidationError(
        "Vous devez accepter la politique de confidentialité avant de discuter",
      );
    }
    const conversation = await deps.conversations.create(organizationId, {
      linkId: link.id,
      visitorNom: "",
      visitorEmail: "",
      visitorContacts: [],
      appUserId: null,
      consentementAt: consentementRequis ? new Date().toISOString() : null,
      confidentialiteId: consentementRequis ? channel.confidentialiteId : null,
      channel: channelKind,
    });
    await prepareChatbotConfig(deps, link, conversation);
    return { conversation, appUser: null, resumed: false };
  }

  if (link.type === "standard" && channel.identificationMode === "otp") {
    const verified = input.verifiedEmail;
    if (verified === undefined) {
      throw new ValidationError("Vérification email requise");
    }
    const email = verified.email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) throw new ValidationError("Email invalide");
    const source =
      input.visitor !== null && typeof input.visitor === "object" && !Array.isArray(input.visitor)
        ? (input.visitor as Record<string, unknown>)
        : {};
    const nom = typeof source.nom === "string" ? source.nom.trim() : "";
    const contacts = parseContacts(source.contacts);
    const consentementRequis = channel.confidentialiteId !== null;
    const consentement = input.consentement === true;
    if (consentementRequis && !consentement) {
      throw new ValidationError(
        "Vous devez accepter la politique de confidentialité avant de discuter",
      );
    }
    const appUser = await findOrCreateVisitorAppUser(
      deps.appUsers,
      organizationId,
      { nom: nom === "" ? (email.split("@")[0] ?? email) : nom, email, contacts },
      link.id,
    );
    const existing =
      input.forceNew === true
        ? null
        : await deps.conversations.findOpenByLinkAndAppUser(
            organizationId,
            link.id,
            appUser.id,
            channelKind,
            null,
          );
    if (existing !== null) {
      await deps.conversations.markEmailVerified?.(
        organizationId,
        existing.id,
        verified.verifiedAt,
      );
      await prepareChatbotConfig(deps, link, existing);
      return { conversation: existing, appUser, resumed: true };
    }
    const conversation = await deps.conversations.create(organizationId, {
      linkId: link.id,
      visitorNom: nom === "" ? (email.split("@")[0] ?? email) : nom,
      visitorEmail: email,
      visitorContacts: contacts,
      appUserId: appUser.id,
      consentementAt: consentementRequis && consentement ? new Date().toISOString() : null,
      confidentialiteId: consentementRequis ? channel.confidentialiteId : null,
      channel: channelKind,
    });
    await deps.conversations.markEmailVerified?.(
      organizationId,
      conversation.id,
      verified.verifiedAt,
    );
    await prepareChatbotConfig(deps, link, conversation);
    return { conversation, appUser, resumed: false };
  }

  if (link.type === "standard" && channel.identificationMode === "registered") {
    if (
      deps.appUserAuth === undefined ||
      deps.emailSettings === undefined ||
      input.appUserSessionToken === undefined ||
      input.appUserSessionToken === null
    ) {
      throw new ForbiddenError("Authentification requise pour cette application");
    }
    const session = await getAppUserSessionState(
      {
        links: deps.links,
        organizations: deps.organizations,
        appUsers: deps.appUsers,
        auth: deps.appUserAuth,
        emailSettings: deps.emailSettings,
      },
      input.appUserSessionToken,
      { organizationId, linkId: link.id },
    );
    if (session === null) {
      throw new ForbiddenError("Session utilisateur requise ou inscription inactive");
    }
    const appUser = session.appUser;
    const existing =
      input.forceNew === true
        ? null
        : await deps.conversations.findOpenByLinkAndAppUser(
            organizationId,
            link.id,
            appUser.id,
            channelKind,
            "registered",
          );
    if (existing !== null) {
      await prepareChatbotConfig(deps, link, existing);
      return { conversation: existing, appUser, resumed: true };
    }
    const consentementRequis = channel.confidentialiteId !== null;
    const consentement = input.consentement === true;
    if (consentementRequis && !consentement) {
      throw new ValidationError(
        "Vous devez accepter la politique de confidentialité avant de discuter",
      );
    }
    const conversation = await deps.conversations.create(organizationId, {
      linkId: link.id,
      visitorNom: `${appUser.nom} ${appUser.prenom}`.trim() || appUser.email,
      visitorEmail: appUser.email,
      visitorContacts: [],
      appUserId: appUser.id,
      consentementAt: consentementRequis && consentement ? new Date().toISOString() : null,
      confidentialiteId: consentementRequis ? channel.confidentialiteId : null,
      channel: channelKind,
      identificationMode: "registered",
    });
    await prepareChatbotConfig(deps, link, conversation);
    return { conversation, appUser, resumed: false };
  }

  if (link.type === "standard") {
    if (channel.identificationMode !== "contact") {
      throw new ValidationError("Mode d'identification indisponible");
    }
    const source =
      input.visitor !== null && typeof input.visitor === "object" && !Array.isArray(input.visitor)
        ? (input.visitor as Record<string, unknown>)
        : {};
    const nom = typeof source.nom === "string" ? source.nom.trim() : "";
    const email = typeof source.email === "string" ? source.email.trim().toLowerCase() : "";
    if (nom === "" || !EMAIL_PATTERN.test(email)) {
      throw new ValidationError("Nom et email valides requis avant de discuter");
    }
    const contacts = parseContacts(source.contacts);

    const consentementRequis = channel.confidentialiteId !== null;
    const consentement = input.consentement === true;
    if (consentementRequis && !consentement) {
      throw new ValidationError(
        "Vous devez accepter la politique de confidentialité avant de discuter",
      );
    }
    const consentementAt = consentementRequis && consentement ? new Date().toISOString() : null;

    const appUser = await findOrCreateVisitorAppUser(
      deps.appUsers,
      organizationId,
      { nom, email, contacts },
      link.id,
    );

    const existing = await deps.conversations.findOpenByLinkAndAppUser(
      organizationId,
      link.id,
      appUser.id,
      channelKind,
    );
    if (existing !== null) {
      await prepareChatbotConfig(deps, link, existing);
      return { conversation: existing, appUser, resumed: true };
    }
    const conversation = await deps.conversations.create(organizationId, {
      linkId: link.id,
      visitorNom: nom,
      visitorEmail: email,
      visitorContacts: contacts,
      appUserId: appUser.id,
      consentementAt,
      confidentialiteId: consentementAt !== null ? channel.confidentialiteId : null,
      channel: channelKind,
    });
    await prepareChatbotConfig(deps, link, conversation);
    return { conversation, appUser, resumed: false };
  }

  let appUser: AppUser | null = null;
  if (link.appUserId !== null) {
    appUser = await deps.appUsers.findById(organizationId, link.appUserId);
  }
  if (appUser !== null) {
    const existing = await deps.conversations.findOpenByLinkAndAppUser(
      organizationId,
      link.id,
      appUser.id,
      channelKind,
    );
    if (existing !== null) {
      await prepareChatbotConfig(deps, link, existing);
      return { conversation: existing, appUser, resumed: true };
    }
  }
  const conversation = await deps.conversations.create(organizationId, {
    linkId: link.id,
    visitorNom: appUser ? `${appUser.nom} ${appUser.prenom}`.trim() : "",
    visitorEmail: appUser?.email ?? "",
    visitorContacts: [],
    appUserId: appUser?.id ?? null,
    consentementAt: null,
    confidentialiteId: null,
    channel: channelKind,
  });
  await prepareChatbotConfig(deps, link, conversation);
  return { conversation, appUser, resumed: false };
}

export type InternalConversationDependencies = StartConversationDependencies & {
  users: UserRepository;
  internalAccess: InternalChatAccessRepository;
};

/**
 * Démarre ou reprend la conversation interne d'un utilisateur ONIR-CMS.
 * L'identité vient de l'acteur session ; seuls les utilisateurs nommément
 * autorisés (ou administrateurs) peuvent ouvrir le lien interne.
 */
export async function startInternalConversation(
  deps: InternalConversationDependencies,
  actor: Actor,
  linkId: string,
  conversationId?: string,
): Promise<StartedConversation> {
  assertCan(actor, "chat:use");
  const organizationId = organizationOf(actor);
  const link = await deps.links.findById(organizationId, linkId);
  if (link === null || !link.actif) throw new NotFoundError("Assistant introuvable");
  const channel = channelsForLink(link).page;
  if (!channel.enabled || channel.identificationMode !== "internal" || link.type !== "standard") {
    throw new NotFoundError("Assistant interne introuvable");
  }
  const organization = await deps.organizations.findById(organizationId);
  if (organization === null || organization.suspendedAt !== null) {
    throw new NotFoundError("Assistant introuvable");
  }
  const isAdmin = actor.isSuperAdmin || actor.role === "admin";
  if (!isAdmin && !(await deps.internalAccess.isGranted(organizationId, linkId, actor.id))) {
    throw new ForbiddenError("Accès à cet assistant non autorisé");
  }
  const userRecord = await deps.users.findById(actor.id);
  if (userRecord === null || !userRecord.actif) {
    throw new ForbiddenError("Utilisateur inactif");
  }
  const user = toPublicUser(userRecord);

  if (conversationId !== undefined) {
    const target = await deps.conversations.findById(organizationId, conversationId);
    if (
      target === null ||
      target.accessMode !== "internal" ||
      target.linkId !== linkId ||
      (!isAdmin && target.internalUserId !== user.id)
    ) {
      throw new NotFoundError("Conversation introuvable");
    }
    return { conversation: target, appUser: null, resumed: true };
  }

  const open = await deps.conversations.findOpenByLinkAndInternalUser(
    organizationId,
    linkId,
    user.id,
  );
  if (open !== null) {
    await prepareChatbotConfig(deps, link, open);
    return { conversation: open, appUser: null, resumed: true };
  }

  const conversation = await deps.conversations.create(organizationId, {
    linkId,
    visitorNom: displayUserName(user),
    visitorEmail: user.email,
    visitorContacts: [],
    appUserId: null,
    consentementAt: null,
    confidentialiteId: null,
    channel: "page",
    accessMode: "internal",
    internalUserId: user.id,
  });
  await prepareChatbotConfig(deps, link, conversation);
  return { conversation, appUser: null, resumed: false };
}
