import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, UnprocessableError, ValidationError } from "@/application/errors";
import type { AiProviderModelRepository } from "@/application/ports/ai-model-repository";
import type { AiProviderRepository } from "@/application/ports/ai-provider-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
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
import {
  type ProjectOrientationFilter,
  parseProjectOrientationInput,
} from "@/application/use-cases/links/link-project-orientation";
import { resolveProfileModelId } from "@/application/use-cases/links/profile-model";
import { parseRegistrationSettings } from "@/domain/entities/app-user-auth";
import {
  type ChatLink,
  type ChatLinkChannels,
  channelsForLink,
  legacyChannelFields,
  parseLinkSources,
  parseUserStateEnabled,
} from "@/domain/entities/chat";
import {
  type ChatbotConfigInput,
  parseChatbotConfigForPersistence,
} from "@/domain/entities/chatbot-config";
import type { FicheSearchToolConfig } from "@/domain/fiche-search-tool";
import {
  assertSearchToolConfigAllowedForLink,
  defaultSearchToolConfig,
  FicheSearchToolConfigError,
} from "@/domain/fiche-search-tool-config";
import { generateLinkToken, hashLinkToken } from "@/domain/link-token";
import { publicLinkBaseUrl } from "@/lib/env";
import { decryptLinkToken, encryptLinkToken } from "@/lib/link-crypto";

export type ChatLinksDependencies = {
  links: ChatLinkRepository;
};

export type ManageChatLinksDependencies = ChatLinksDependencies & {
  visualTemplates: VisualTemplateRepository;
  aiProviders?: AiProviderRepository;
  aiModels?: AiProviderModelRepository;
  /** Configuration chatbot autonome (ADR-0049). */
  configs?: ChatbotConfigRepository;
  /** Bibliothèque des fiches réutilisables (publication automatique). */
  ficheCollectes?: FicheCollecteRepository;
};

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

/** US-LIENS-001 — liste des liens (admin/marketeur). */
export async function listChatLinks(
  deps: ChatLinksDependencies,
  actor: Actor,
  filter?: { projectOrientation?: ProjectOrientationFilter | null },
): Promise<ChatLink[]> {
  assertCan(actor, "links:list");
  return deps.links.list(organizationOf(actor), filter);
}

export type CopiedChatLink = {
  link: ChatLink;
  /** Jeton en clair, recopiable à volonté (chiffré en base, jamais en clair). */
  token: string;
  /** URL partageable stable. */
  url: string;
  /**
   * Vrai si le jeton a dû être régénéré (ligne legacy sans chiffré) :
   * dans ce cas uniquement, l'ancienne URL est invalidée.
   */
  rotated: boolean;
};

/**
 * US-LIENS-001 — copie du lien d'une ligne (URL stable, sans rotation).
 * Les lignes legacy (sans chiffré) sont migrées : un nouveau jeton est
 * généré une fois, puis l'URL devient stable.
 */
export async function copyChatLink(
  deps: ChatLinksDependencies,
  actor: Actor,
  id: string,
): Promise<CopiedChatLink> {
  assertCan(actor, "links:create");
  const organizationId = organizationOf(actor);

  const existing = await deps.links.findById(organizationId, id);
  if (existing === null) {
    throw new NotFoundError("Lien introuvable");
  }
  const stored = await deps.links.getTokenEnc(organizationId, id);
  if (stored !== null) {
    try {
      const token = decryptLinkToken(stored);
      return { link: existing, token, url: `${publicLinkBaseUrl()}/l/${token}`, rotated: false };
    } catch {
      // Chiffré illisible (clé tournée ?) : régénération ci-dessous.
    }
  }

  const token = generateLinkToken();
  const link = await deps.links.setLinkToken(organizationId, id, {
    tokenHash: hashLinkToken(token),
    tokenEnc: encryptLinkToken(token),
  });
  if (link === null) {
    throw new NotFoundError("Lien introuvable");
  }
  return { link, token, url: `${publicLinkBaseUrl()}/l/${token}`, rotated: true };
}
/**
 * US-LIENS-001 — édition globale d'un lien (admin/marketeur) : libellé et
 * expiration. Date vide ⇒ sans expiration. Mêmes règles que la création
 * (fin de jour inclusive, passé refusé ; libellé 120 caractères maximum).
 */
export async function updateChatLink(
  deps: ManageChatLinksDependencies,
  actor: Actor,
  id: string,
  input: unknown,
): Promise<ChatLink> {
  assertCan(actor, "links:update");
  return updateChatLinkForOrganization(deps, organizationOf(actor), id, input, () =>
    assertCan(actor, "ai:assign"),
  );
}

export async function updateChatLinkForOrganization(
  deps: ManageChatLinksDependencies,
  organizationId: string,
  id: string,
  input: unknown,
  canAssignAi: () => void = () => undefined,
): Promise<ChatLink> {
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  if (
    !("label" in source) &&
    !("surface" in source) &&
    !("identificationMode" in source) &&
    !("expiresAt" in source) &&
    !("actif" in source) &&
    !("sources" in source) &&
    !("confidentialiteId" in source) &&
    !("userStateEnabled" in source) &&
    !("visualTemplateId" in source) &&
    !("visualTemplateVersion" in source) &&
    !("visualTemplateConfig" in source) &&
    !("visualTemplateParams" in source) &&
    !("widgetConfig" in source) &&
    !("channels" in source) &&
    !("registrationRequiresApproval" in source) &&
    !("registrationTwoFactorRequired" in source) &&
    !("profileModelId" in source) &&
    !("projectOrientation" in source) &&
    !("aiEnabled" in source) &&
    !("aiProviderId" in source) &&
    !("aiModel" in source) &&
    !("maxFiches" in source) &&
    !("maxTokens" in source) &&
    !("tokenResetMode" in source) &&
    !("tokenResetDays" in source) &&
    !("config" in source)
  ) {
    throw new NotFoundError("Rien à modifier");
  }

  const existing = await deps.links.findById(organizationId, id);
  if (existing === null) {
    throw new NotFoundError("Lien introuvable");
  }
  const existingChannels = channelsForLink(existing);
  const quotas = parseLinkQuotas(source, existing.quotas);
  const aiAssignment = parseAiAssignmentInput(source, {
    aiProviderId: existing.aiProviderId,
    aiModel: existing.aiModel,
  });
  if (aiAssignment !== null) {
    canAssignAi();
    await assertAssignableProvider(deps, organizationId, aiAssignment);
  }

  if (
    "registrationTwoFactorRequired" in source &&
    typeof source.registrationTwoFactorRequired !== "boolean"
  )
    throw new ValidationError("Politique 2FA invalide");
  const registrationSettings = parseRegistrationSettings({
    registrationRequiresApproval:
      "registrationRequiresApproval" in source
        ? source.registrationRequiresApproval
        : existing.registrationRequiresApproval,
    registrationTwoFactorRequired:
      "registrationTwoFactorRequired" in source
        ? source.registrationTwoFactorRequired
        : existing.registrationTwoFactorRequired,
  });
  const channelFieldsChanged = [
    "channels",
    "surface",
    "identificationMode",
    "confidentialiteId",
    "visualTemplateId",
    "visualTemplateVersion",
    "visualTemplateConfig",
    "visualTemplateParams",
    "widgetConfig",
  ].some((key) => key in source);
  const channels = channelFieldsChanged
    ? await resolveLinkChannels({
        type: existing.type,
        source,
        existing: existingChannels,
        visualTemplates: deps.visualTemplates,
        organizationId,
      })
    : existingChannels;

  const profileEdited = "profileModelId" in source;
  // Security-only changes must also protect a historical registered link without a profile model.
  // Activation of registered mode, approval changes and profile edits retain the existing checks.
  const registrationEdited = "registrationRequiresApproval" in source;
  const registeredActivation =
    channels.page.identificationMode === "registered" &&
    (existingChannels.page.identificationMode !== "registered" ||
      (channels.page.enabled && !existingChannels.page.enabled) ||
      (source.actif === true && !existing.actif));
  const validateProfile =
    profileEdited ||
    registeredActivation ||
    (channels.page.identificationMode === "registered" && registrationEdited);
  const profileModelId = validateProfile
    ? await resolveProfileModelId(
        {
          links: deps.links,
          ...(deps.ficheCollectes === undefined ? {} : { fiches: deps.ficheCollectes }),
        },
        organizationId,
        profileEdited ? source.profileModelId : existing.profileModelId,
        existing.id,
      )
    : (existing.profileModelId ?? null);
  const summary = legacyChannelFields(channels);
  const nextProjectOrientation =
    "projectOrientation" in source
      ? parseProjectOrientationInput(source.projectOrientation)
      : undefined;
  const nextAiEnabled =
    "aiEnabled" in source
      ? parseAiEnabled(source.aiEnabled, existing.aiEnabled !== false)
      : existing.aiEnabled !== false;
  if ("aiEnabled" in source && nextAiEnabled) {
    const support = await selectedTemplateAiSupport(deps.visualTemplates, channels);
    if (support.selected && !support.supported) {
      throw new ValidationError(
        "Activez les fonctionnalités IA uniquement avec un template compatible (ai_assistant et messages)",
      );
    }
  }

  // La configuration est validée AVANT toute écriture : un refus de garde ne
  // doit pas laisser une mise à jour partielle du lien (ADR-0067 §2.5).
  let parsedConfig: ChatbotConfigInput | null = null;
  const configRepository = deps.configs;
  if ("config" in source) {
    const parsed = parseChatbotConfigForPersistence(source.config);
    if (!parsed.ok) {
      throw new ValidationError(parsed.errors.join(" ; "));
    }
    assertPublicSearchToolConfig(
      channels,
      parsed.value.informationSources?.fiches ??
        parsed.value.searchTool ??
        defaultSearchToolConfig(),
    );
    if (configRepository === undefined) {
      throw new ValidationError("Configuration chatbot indisponible");
    }
    parsedConfig = parsed.value;
  }

  if (
    validateProfile &&
    channels.page.identificationMode === "registered" &&
    profileModelId === null
  ) {
    throw new ValidationError(
      "Choisissez un modèle de fiches de profil pour activer le mode Utilisateur inscrit",
    );
  }
  const updatedRaw = await deps.links.updateDetails(organizationId, id, {
    label: "label" in source ? parseLabel(source.label) : existing.label,
    ...summary,
    expiresAt: "expiresAt" in source ? parseExpiresAt(source.expiresAt) : existing.expiresAt,
    actif:
      "actif" in source
        ? (() => {
            if (typeof source.actif !== "boolean")
              throw new ValidationError("État d'activation invalide");
            return source.actif;
          })()
        : existing.actif,
    sources: "sources" in source ? parseLinkSources(source.sources) : existing.sources,
    userStateEnabled:
      "userStateEnabled" in source
        ? parseUserStateEnabled(source.userStateEnabled)
        : existing.userStateEnabled,
    channels,
    ...("registrationRequiresApproval" in source
      ? { registrationRequiresApproval: registrationSettings.registrationRequiresApproval }
      : {}),
    ...("registrationTwoFactorRequired" in source
      ? { registrationTwoFactorRequired: registrationSettings.registrationTwoFactorRequired }
      : {}),
    ...(profileEdited ? { profileModelId } : {}),
    ...(nextProjectOrientation === undefined ? {} : { projectOrientation: nextProjectOrientation }),
    ...("aiEnabled" in source ? { aiEnabled: nextAiEnabled } : {}),
    aiProviderId: aiAssignment === null ? existing.aiProviderId : aiAssignment.aiProviderId,
    aiModel: aiAssignment === null ? existing.aiModel : aiAssignment.aiModel,
    ...quotas,
  });
  if (updatedRaw === null) {
    throw new NotFoundError("Lien introuvable");
  }
  const updated: ChatLink = { ...updatedRaw, channels };

  if (parsedConfig !== null) {
    if (configRepository === undefined) {
      throw new ValidationError("Configuration chatbot indisponible");
    }
    const config = await configRepository.createVersion(
      organizationId,
      id,
      parsedConfig,
      updated.createdBy,
    );
    if (deps.ficheCollectes !== undefined) {
      try {
        await publishChatbotFiches(
          { fiches: deps.ficheCollectes },
          organizationId,
          parsedConfig.fiches,
          updated.createdBy,
        );
      } catch (error) {
        console.error(
          "[fiches-collecte] publication automatique impossible :",
          error instanceof Error ? error.message : error,
        );
      }
    }
    return { ...updated, currentConfigId: config.id };
  }
  return updated;
}

/**
 * US-LIENS-001 — suppression définitive d'un lien (avec ses conversations
 * en cascade). Remplace la révocation : l'utilisateur attend une vraie
 * suppression, pas une ligne conservée.
 */
/** Réinitialise le budget tokens courant d'un chatbot (ADR-0048). */
export async function resetChatLinkTokens(
  deps: ChatLinksDependencies,
  actor: Actor,
  id: string,
): Promise<ChatLink> {
  assertCan(actor, "links:update");
  if (deps.links.resetTokenUsage === undefined) {
    throw new NotFoundError("Lien introuvable");
  }
  const link = await deps.links.resetTokenUsage(organizationOf(actor), id);
  if (link === null) {
    throw new NotFoundError("Lien introuvable");
  }
  return link;
}

/** Suppression groupée (admin/marketeur), scopée à l'organisation. */
export async function deleteChatLinks(
  deps: ChatLinksDependencies,
  actor: Actor,
  ids: unknown,
): Promise<{ deleted: number; requested: number; missing: number }> {
  assertCan(actor, "links:revoke");

  if (!Array.isArray(ids)) {
    throw new ValidationError("Identifiants invalides");
  }
  if (ids.some((id) => typeof id !== "string" || id.trim() === "")) {
    throw new ValidationError("Identifiants invalides");
  }
  const normalized = [...new Set(ids.map((id) => (id as string).trim()))];
  if (normalized.length === 0) {
    throw new ValidationError("Aucun chatbot sélectionné");
  }
  if (normalized.length > 500) {
    throw new ValidationError("Trop de chatbots sélectionnés (500 maximum)");
  }

  let deleted = 0;
  if (deps.links.deleteMany !== undefined) {
    deleted = await deps.links.deleteMany(organizationOf(actor), normalized);
  } else {
    for (const id of normalized) {
      if (await deps.links.delete(organizationOf(actor), id)) deleted += 1;
    }
  }
  return {
    deleted,
    requested: normalized.length,
    missing: normalized.length - deleted,
  };
}

export async function deleteChatLink(
  deps: ChatLinksDependencies,
  actor: Actor,
  id: string,
): Promise<void> {
  assertCan(actor, "links:revoke");
  return deleteChatLinkForOrganization(deps, organizationOf(actor), id);
}

export async function deleteChatLinkForOrganization(
  deps: ChatLinksDependencies,
  organizationId: string,
  id: string,
): Promise<void> {
  const deleted = await deps.links.delete(organizationId, id);
  if (!deleted) {
    throw new NotFoundError("Lien introuvable");
  }
}
