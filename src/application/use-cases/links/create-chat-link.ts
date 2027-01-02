import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, UnprocessableError, ValidationError } from "@/application/errors";
import type { AiProviderModelRepository } from "@/application/ports/ai-model-repository";
import type { AiProviderRepository } from "@/application/ports/ai-provider-repository";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ChatbotProvisioningRepository } from "@/application/ports/chatbot-provisioning-repository";
import type { ConfidentialiteRepository } from "@/application/ports/confidentialite-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { publishChatbotFiches } from "@/application/use-cases/fiches-collecte/manage-fiche-collectes";
import {
  assertAssignableProvider,
  parseAiAssignmentInput,
} from "@/application/use-cases/links/link-ai-assignment";
import {
  parseAiEnabled,
  selectedTemplateAiSupport,
} from "@/application/use-cases/links/link-ai-support";
import { resolveLinkChannels } from "@/application/use-cases/links/link-channels";
import {
  parseExpiresAt,
  parseLabel,
  parseLinkQuotas,
} from "@/application/use-cases/links/link-fields";
import { parseProjectOrientationInput } from "@/application/use-cases/links/link-project-orientation";
import { resolveProfileModelId } from "@/application/use-cases/links/profile-model";
import { parseRegistrationSettings } from "@/domain/entities/app-user-auth";
import {
  type ChatLink,
  type ChatLinkChannels,
  type ChatLinkType,
  isChatLinkType,
  legacyChannelFields,
  parseLinkSources,
  parseUserStateEnabled,
} from "@/domain/entities/chat";
import { parseChatbotConfigForPersistence } from "@/domain/entities/chatbot-config";
import type { FicheSearchToolConfig } from "@/domain/fiche-search-tool";
import {
  assertSearchToolConfigAllowedForLink,
  defaultSearchToolConfig,
  FicheSearchToolConfigError,
} from "@/domain/fiche-search-tool-config";
import { generateLinkToken, hashLinkToken } from "@/domain/link-token";
import { encryptLinkToken } from "@/lib/link-crypto";

export type CreateChatLinkDependencies = {
  links: ChatLinkRepository;
  appUsers: AppUserRepository;
  confidentialites: ConfidentialiteRepository;
  visualTemplates: VisualTemplateRepository;
  /** Fournisseurs IA (ADR-0029) — requis pour une affectation explicite. */
  aiProviders?: AiProviderRepository;
  aiModels?: AiProviderModelRepository;
  /** Configuration chatbot autonome (ADR-0049). */
  configs?: ChatbotConfigRepository;
  /** Création transactionnelle lien + config + connaissances (ADR-0060). */
  provisioner?: ChatbotProvisioningRepository;
  /** Bibliothèque des fiches réutilisables (publication automatique). */
  ficheCollectes?: FicheCollecteRepository;
};

export type CreatedChatLink = {
  link: ChatLink;
  /** Jeton en clair, communiqué une seule fois (jamais re-lisible ensuite). */
  token: string;
  /** Bilan des connaissances créées avec le chatbot (ADR-0060). */
  knowledge?: { created: number; skipped: string[] };
};

const MAX_KNOWLEDGE = 10;
const MAX_KNOWLEDGE_TITLE = 120;
const MAX_KNOWLEDGE_CONTENT = 8_000;

function parseProvisioningKnowledge(value: unknown): Array<{ titre: string; contenu: string }> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ValidationError("Liste de connaissances invalide");
  if (value.length > MAX_KNOWLEDGE) {
    throw new ValidationError(`Trop de connaissances (${MAX_KNOWLEDGE} maximum)`);
  }
  const result: Array<{ titre: string; contenu: string }> = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ValidationError("Connaissance invalide");
    }
    const row = entry as Record<string, unknown>;
    const titre = typeof row.titre === "string" ? row.titre.trim() : "";
    const contenu = typeof row.contenu === "string" ? row.contenu.trim() : "";
    if (titre === "" || contenu === "") {
      throw new ValidationError("Chaque connaissance doit avoir un titre et un contenu");
    }
    if (titre.length > MAX_KNOWLEDGE_TITLE || contenu.length > MAX_KNOWLEDGE_CONTENT) {
      throw new ValidationError("Connaissance trop longue");
    }
    const fingerprint = titre.toLocaleLowerCase("fr");
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    result.push({ titre, contenu });
  }
  return result;
}

function assertPublicSearchToolConfig(
  channels: ChatLinkChannels,
  config: FicheSearchToolConfig,
): void {
  try {
    assertSearchToolConfigAllowedForLink(channels, config);
  } catch (error) {
    if (error instanceof FicheSearchToolConfigError) {
      throw new UnprocessableError(error.message);
    }
    throw error;
  }
}

/**
 * US-LIENS-001 — création d'un lien de chat.
 * RM-LIEN-SPEC : type `specifique` ⇒ `appUserId` obligatoire et existant.
 * RM-LIEN-STD : type `standard` ⇒ aucun utilisateur rattaché.
 */
export async function createChatLink(
  deps: CreateChatLinkDependencies,
  actor: Actor,
  input: unknown,
): Promise<CreatedChatLink> {
  assertCan(actor, "links:create");
  return createChatLinkForOrganization(deps, organizationOf(actor), actor.id, input, () =>
    assertCan(actor, "ai:assign"),
  );
}

export async function createChatLinkForOrganization(
  deps: CreateChatLinkDependencies,
  organizationId: string,
  createdBy: string | null,
  input: unknown,
  canAssignAi: () => void = () => undefined,
): Promise<CreatedChatLink> {
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const rawType = typeof source.type === "string" ? source.type : "";
  if (!isChatLinkType(rawType)) {
    throw new ValidationError("Type de lien invalide (specifique ou standard)");
  }
  const type: ChatLinkType = rawType;

  const rawAppUserId = typeof source.appUserId === "string" ? source.appUserId.trim() : "";
  const label = parseLabel(source.label);
  const expiresAt = parseExpiresAt(source.expiresAt);

  const aiAssignment = parseAiAssignmentInput(source);
  if (aiAssignment !== null && aiAssignment.aiProviderId !== null) {
    canAssignAi();
    await assertAssignableProvider(deps, organizationId, aiAssignment);
  }

  const sources = parseLinkSources(source.sources);
  const userStateEnabled = parseUserStateEnabled(source.userStateEnabled);
  const registrationSettings = parseRegistrationSettings(source);
  const profileModelId = await resolveProfileModelId(
    {
      links: deps.links,
      ...(deps.ficheCollectes === undefined ? {} : { fiches: deps.ficheCollectes }),
    },
    organizationId,
    source.profileModelId,
  );
  const quotas = parseLinkQuotas(source);
  const activeConfidentialites = await deps.confidentialites.listActives(organizationId);
  const channels = await resolveLinkChannels({
    type,
    source,
    defaultConfidentialiteId: activeConfidentialites[0]?.id ?? null,
    visualTemplates: deps.visualTemplates,
    organizationId,
  });
  const summary = legacyChannelFields(channels);
  const projectOrientation = parseProjectOrientationInput(source.projectOrientation);
  const templateSupport = await selectedTemplateAiSupport(deps.visualTemplates, channels);
  const aiEnabled =
    source.aiEnabled === undefined
      ? templateSupport.selected
        ? templateSupport.supported
        : true
      : parseAiEnabled(source.aiEnabled, true);
  if (aiEnabled && templateSupport.selected && !templateSupport.supported) {
    throw new ValidationError(
      "Activez les fonctionnalités IA uniquement avec un template compatible (ai_assistant et messages)",
    );
  }

  if (source.config === undefined || source.config === null) {
    throw new ValidationError("Une configuration de collecte est requise");
  }
  const configInput = parseChatbotConfigForPersistence(source.config);
  if (configInput.ok === false) {
    throw new ValidationError(configInput.errors.join(" ; "));
  }
  assertPublicSearchToolConfig(
    channels,
    configInput.value.informationSources?.fiches ??
      configInput.value.searchTool ??
      defaultSearchToolConfig(),
  );
  const knowledge = parseProvisioningKnowledge(source.knowledge);

  if (type === "specifique") {
    if (channels.page.identificationMode !== "contact") {
      throw new ValidationError(
        "Un lien spécifique utilise l’utilisateur rattaché : le mode anonyme est indisponible",
      );
    }
    if (rawAppUserId === "") {
      throw new ValidationError("Un lien spécifique exige un utilisateur rattaché");
    }
    const appUser = await deps.appUsers.findById(organizationId, rawAppUserId);
    if (appUser === null) {
      throw new NotFoundError("Utilisateur introuvable");
    }
  } else if (rawAppUserId !== "") {
    throw new ValidationError("Un lien standard ne porte aucun utilisateur");
  }

  const token = generateLinkToken();
  if (channels.page.identificationMode === "registered" && profileModelId === null) {
    throw new ValidationError(
      "Choisissez un modèle de fiches de profil pour activer le mode Utilisateur inscrit",
    );
  }
  const linkInput = {
    tokenHash: hashLinkToken(token),
    tokenEnc: encryptLinkToken(token),
    label,
    type,
    ...summary,
    appUserId: type === "specifique" ? rawAppUserId : null,
    createdBy,
    expiresAt,
    sources,
    userStateEnabled,
    ...registrationSettings,
    profileModelId,
    channels,
    projectOrientation,
    aiEnabled,
    aiProviderId: aiAssignment?.aiProviderId ?? null,
    aiModel: aiAssignment?.aiModel ?? null,
    ...quotas,
  };
  let link: ChatLink;
  let knowledgeResult: { created: number; skipped: string[] } | undefined;
  if (knowledge.length > 0 && configInput.ok) {
    if (deps.provisioner === undefined) {
      throw new ValidationError("Création transactionnelle indisponible");
    }
    const provisioned = await deps.provisioner.create({
      organizationId,
      link: linkInput,
      config: configInput.value,
      records: knowledge.map((item) => ({
        modelKey: "connaissances",
        data: item,
        deduplicateBy: "titre",
        legacyOrigin: "ai" as const,
      })),
      legacySelectionModelKey: "connaissances",
      createdBy,
    });
    const loaded = await deps.links.findById(organizationId, provisioned.linkId);
    if (loaded === null) throw new Error("Lien créé introuvable");
    link = loaded;
    knowledgeResult = provisioned.records;
  } else {
    const created = await deps.links.create(organizationId, linkInput);
    link = { ...created, channels };
  }
  if (knowledgeResult === undefined && configInput.ok) {
    if (deps.configs === undefined) {
      await deps.links.delete(organizationId, link.id);
      throw new ValidationError("Configuration chatbot indisponible");
    }
    try {
      const config = await deps.configs.createVersion(
        organizationId,
        link.id,
        configInput.value,
        createdBy,
      );
      link = { ...link, currentConfigId: config.id };
    } catch (error) {
      // Compensation : aucun chatbot config-only orphelin si la config échoue.
      await deps.links.delete(organizationId, link.id);
      throw error;
    }
  }
  if (configInput.ok && deps.ficheCollectes !== undefined) {
    try {
      await publishChatbotFiches(
        { fiches: deps.ficheCollectes },
        organizationId,
        configInput.value.fiches,
        createdBy,
      );
    } catch (error) {
      console.error(
        "[fiches-collecte] publication automatique impossible :",
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { link, token, ...(knowledgeResult === undefined ? {} : { knowledge: knowledgeResult }) };
}
