import { NotFoundError } from "@/application/errors";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type {
  ConversationRepository,
  SourceEnrichmentGuards,
} from "@/application/ports/conversation-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import { type ConversationSource, conversationSourcesBlock } from "@/domain/conversation-sources";
import type { ChatMessage, Conversation } from "@/domain/entities/chat";
import { resolveFieldUsage } from "@/domain/entities/chatbot-information";
import type { PendingSourceEnrichment } from "@/domain/source-enrichment";
import type { MessageBlock } from "@/domain/tool-blocks";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import {
  projectConversationSource,
  publicConversationSource,
} from "./conversation-source-projection";
import { traceDataSource } from "./data-source-diagnostics";

export type SourceEnrichmentDependencies = {
  organizations: Pick<OrganizationRepository, "findById">;
  links: Pick<ChatLinkRepository, "findById">;
  configs: Pick<ChatbotConfigRepository, "currentForLink">;
  conversations: Pick<ConversationRepository, "findMessage"> &
    Required<Pick<ConversationRepository, "completeSourceEnrichment">>;
  fiches: Required<Pick<FicheRepository, "listForModelRuntime">>;
  ficheCollectes: Pick<FicheCollecteRepository, "list">;
};

/** Publication des seuls compléments déjà choisis par l'IA. Aucun appel IA,
 * aucune nouvelle recherche de pertinence. La lecture ciblée revalide les droits
 * et vérifie que la projection correspond encore à celle sélectionnée.
 */
export async function completeSourceEnrichment(
  deps: SourceEnrichmentDependencies,
  conversation: Conversation,
  messageId: string,
): Promise<ChatMessage> {
  const { organizationId, linkId, id: conversationId } = conversation;
  const [organization, link, message] = await Promise.all([
    deps.organizations.findById(organizationId),
    deps.links.findById(organizationId, linkId),
    deps.conversations.findMessage(organizationId, messageId),
  ]);
  if (
    organization === null ||
    organization.suspendedAt !== null ||
    link === null ||
    !link.actif ||
    (link.expiresAt !== null && Date.parse(link.expiresAt) <= Date.now()) ||
    message === null ||
    message.conversationId !== conversationId ||
    message.role !== "assistant"
  ) {
    throw new NotFoundError("Message introuvable");
  }
  const pending = message.blocks.find(
    (block): block is PendingSourceEnrichment =>
      block.type === "source_enrichment" && block.status === "pending",
  );
  if (pending === undefined) return message;
  const config = await deps.configs.currentForLink(organizationId, linkId);
  const sources: ConversationSource[] = [];
  const guards: SourceEnrichmentGuards = { sources: [], models: [] };
  // Configuration versionnée : toute modification annule le plan précédent,
  // même si elle paraît sans rapport avec les sources. Pas d'élargissement.
  if (
    config !== null &&
    config.id === pending.configId &&
    link.currentConfigId === pending.configId &&
    conversation.interventionMode === "ai" &&
    conversation.archivee !== true
  ) {
    const models = await deps.ficheCollectes.list(organizationId);
    guards.models = models.map(({ id, version }) => ({ id, version }));
    const byKey = new Map(models.map((model) => [model.key, model]));
    const policies = config.informationSources?.dataSources?.models;
    for (const ref of pending.refs) {
      const model = byKey.get(ref.modelKey);
      const policy =
        policies !== undefined && Object.hasOwn(policies, ref.modelKey)
          ? policies[ref.modelKey]
          : undefined;
      if (
        model === undefined ||
        policy?.enabled !== true ||
        policy.fieldUsage === undefined ||
        policy.restitutionTiming !== "deferred"
      )
        continue;
      const rows = await deps.fiches.listForModelRuntime(organizationId, linkId, model.key, [
        ref.id,
      ]);
      const fiche = rows.find((row) => row.id === ref.id && row.organizationId === organizationId);
      if (
        fiche === undefined ||
        (policy.mode === "selected" &&
          !policy.ficheIds.some((id) => id === fiche.id || id === fiche.legacyId))
      )
        continue;
      const contextModel = {
        ...model,
        fields: model.fields.filter(
          (field) => resolveFieldUsage(policy, field.name) !== "excluded",
        ),
      };
      const projected = publicConversationSource(
        projectConversationSource(fiche, contextModel, linkId, { models, policy }),
        policy,
      );
      if (projected === null || sourceResourceDigest(JSON.stringify(projected)) !== ref.digest)
        continue;
      sources.push(projected);
      guards.sources.push({ id: fiche.id, modelId: model.id, data: fiche.data });
    }
  }
  const blocks: MessageBlock[] = sources.length === 0 ? [] : [conversationSourcesBlock(sources)];
  blocks.push({
    type: "source_enrichment",
    contractVersion: 1,
    status: sources.length === 0 ? "empty" : "completed",
  });
  const saved = await deps.conversations.completeSourceEnrichment(
    organizationId,
    conversationId,
    messageId,
    pending,
    blocks,
    guards,
  );
  if (saved !== null) {
    traceDataSource({
      organizationId,
      linkId,
      configId: pending.configId,
      conversationId,
      stage: "source_enrichment",
      status: sources.length === 0 ? "empty" : "ok",
      count: sources.length,
    });
    return saved;
  }
  // Un concurrent a pu consommer le marqueur. Une configuration changée entre
  // lecture et écriture peut aussi avoir empêché le CAS ; le prochain appel
  // invalidera le plan. Aucun résultat non persisté n'est exposé.
  const latest = await deps.conversations.findMessage(organizationId, messageId);
  if (latest === null || latest.conversationId !== conversationId || latest.role !== "assistant")
    throw new NotFoundError("Message introuvable");
  return latest;
}
