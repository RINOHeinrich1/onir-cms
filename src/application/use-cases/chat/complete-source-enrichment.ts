import { randomUUID } from "node:crypto";
import { NotFoundError } from "@/application/errors";
import type { AiClient, AiTokenUsage } from "@/application/ports/ai-client";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type {
  ConversationRepository,
  SourceEnrichmentGuards,
} from "@/application/ports/conversation-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import { withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { fallbackAiClient } from "@/application/use-cases/ai/with-fallback";
import { aiOperation } from "@/domain/ai-operations";
import {
  type ConversationSource,
  conversationSourcesBlock,
  MAX_CONVERSATION_SOURCES,
} from "@/domain/conversation-sources";
import type { ChatMessage, Conversation } from "@/domain/entities/chat";
import { chatLinkBlockReason } from "@/domain/entities/chat";
import { resolveFieldUsage } from "@/domain/entities/chatbot-information";
import type { PendingSourceEnrichment } from "@/domain/source-enrichment";
import type { MessageBlock } from "@/domain/tool-blocks";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import {
  projectConversationSource,
  publicConversationSource,
} from "./conversation-source-projection";
import { sourceElapsedMs, traceDataSource } from "./data-source-diagnostics";
import { eligibleDeferredModels } from "./deferred-retrieval-plan";
import { completeWithFinalSourceSelection } from "./final-source-selection";
import { executeUnifiedDataSources } from "./unified-data-sources";

export type SourceEnrichmentDependencies = {
  organizations: Pick<OrganizationRepository, "findById">;
  links: Pick<ChatLinkRepository, "findById" | "recordAiUsage">;
  ai?: AiClientFactory;
  configs: Pick<ChatbotConfigRepository, "currentForLink">;
  conversations: Pick<ConversationRepository, "findMessage"> &
    Required<Pick<ConversationRepository, "completeSourceEnrichment">> &
    Pick<ConversationRepository, "claimSourceEnrichment">;
  fiches: Required<Pick<FicheRepository, "listForModelRuntime">>;
  ficheCollectes: Pick<FicheCollecteRepository, "list">;
};

/** Publication 05.A et recherche facultative 05.B. Le claim précède tout appel IA.
 * La relecture ciblée et le CAS final sont communs aux deux parcours.
 */
export async function completeSourceEnrichment(
  deps: SourceEnrichmentDependencies,
  conversation: Conversation,
  messageId: string,
): Promise<ChatMessage> {
  const startedAt = performance.now();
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
  let pending = message.blocks.find(
    (block): block is PendingSourceEnrichment =>
      block.type === "source_enrichment" && block.status === "pending",
  );
  if (pending === undefined) return message;
  const config = await deps.configs.currentForLink(organizationId, linkId);
  const eligible =
    config?.informationSources === undefined
      ? []
      : eligibleDeferredModels(config.informationSources);
  const current =
    config !== null &&
    config.id === pending.configId &&
    link.currentConfigId === pending.configId &&
    conversation.interventionMode === "ai" &&
    conversation.archivee !== true;
  const trace = {
    organizationId,
    linkId,
    conversationId,
    messageId,
    configId: pending.configId,
    phase: "deferred" as const,
  };
  const refs = [...pending.refs];
  const search = pending.search;
  const identity = (ref: { modelKey: string; id: string }) =>
    JSON.stringify([ref.modelKey, ref.id]);
  const existing = new Set(
    message.blocks.flatMap((block) =>
      block.type === "conversation_sources" ? block.sources.map(identity) : [],
    ),
  );
  if (search !== undefined) {
    if (search.claim !== undefined && search.expiresAt > Date.now() && current) {
      traceDataSource({
        ...trace,
        stage: "deferred_claim",
        status: "skipped",
        code: "already_claimed",
      });
      return message;
    }
    if (search.expiresAt <= Date.now() || !current || search.claim !== undefined) {
      traceDataSource({
        ...trace,
        stage: "deferred_claim",
        status: "skipped",
        code: search.expiresAt <= Date.now() ? "expired" : "configuration_changed",
      });
      refs.length = 0; // tâche expirée : aucun retry IA, même après crash.
    } else if (
      config !== null &&
      config.informationSources !== undefined &&
      deps.ai !== undefined &&
      deps.conversations.claimSourceEnrichment !== undefined &&
      chatLinkBlockReason(link) === null &&
      search.modelKeys.every((key) => eligible.includes(key))
    ) {
      const claimed: PendingSourceEnrichment = {
        ...pending,
        search: { ...search, claim: randomUUID() },
      };
      const won = await deps.conversations.claimSourceEnrichment(
        organizationId,
        conversationId,
        messageId,
        pending,
        claimed,
      );
      traceDataSource({
        ...trace,
        stage: "deferred_claim",
        status: won ? "ok" : "skipped",
        code: won ? "claimed" : "claim_conflict",
      });
      if (!won) return (await deps.conversations.findMessage(organizationId, messageId)) ?? message;
      pending = claimed;
      try {
        const target = { organizationId, aiProviderId: link.aiProviderId, aiModel: link.aiModel };
        const client =
          deps.ai.forUsage === undefined
            ? await deps.ai.optionalTarget(target)
            : fallbackAiClient(await deps.ai.forUsage(target, "selection", link.id));
        if (client === null) throw new Error("IA indisponible");
        const ai: AiClient = {
          ...client,
          complete: (request) => {
            const remaining = search.expiresAt - Date.now();
            if (remaining <= 0) throw new Error("Recherche expirée");
            const timeout = AbortSignal.timeout(remaining);
            return client.complete({
              ...request,
              signal:
                request.signal === undefined ? timeout : AbortSignal.any([request.signal, timeout]),
            });
          },
        };
        const recordUsage = async (operation: string, usage: AiTokenUsage): Promise<void> => {
          await deps.links.recordAiUsage?.(organizationId, linkId, {
            conversationId,
            operation,
            ...usage,
          });
        };
        const result = await executeUnifiedDataSources({
          deps: { fiches: deps.fiches, ficheCollectes: deps.ficheCollectes },
          organizationId,
          link,
          config,
          question: search.query,
          ai,
          recordUsage,
          conversationId,
          modelKeys: search.modelKeys,
          phase: "deferred",
        });
        const candidates = result.retrieved.flatMap((entry) =>
          entry.publicSource === null || existing.has(identity(entry.publicSource))
            ? []
            : [{ ref: entry.ref, presentable: true, source: entry.publicSource }],
        );
        if (!result.degraded && candidates.length > 0 && Date.now() < search.expiresAt) {
          const selected = await completeWithFinalSourceSelection({
            ai: withAiUsage(ai, recordUsage, aiOperation("source_enrichment_selection")),
            system: `Sélectionne uniquement des compléments facultatifs pertinents pour le message déjà envoyé. Ne corrige ni ne complète le texte par une nouvelle réponse : content doit être "OK". N'attache aucune source qui contredit le texte. Une liste vide est valide.\n${result.context}`,
            messages: [
              {
                role: "user",
                content: JSON.stringify({ question: search.query, answer: message.content }),
              },
            ],
            maxTokens: 400,
            candidates,
            trace,
          });
          for (const { source } of selected.presented) {
            if (refs.length + existing.size >= MAX_CONVERSATION_SOURCES) break;
            if (refs.some((ref) => identity(ref) === identity(source))) continue;
            refs.push({
              id: source.id,
              modelKey: source.modelKey,
              digest: sourceResourceDigest(JSON.stringify(source)),
            });
          }
        }
      } catch {
        traceDataSource({
          ...trace,
          stage: "deferred_retrieval",
          durationMs: sourceElapsedMs(startedAt),
          status: "failed",
        });
      }
    }
    if (Date.now() >= search.expiresAt) refs.length = 0;
  }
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
    for (const ref of refs) {
      if (existing.has(identity(ref)) || existing.size + sources.length >= MAX_CONVERSATION_SOURCES)
        continue;
      const model = byKey.get(ref.modelKey);
      const policy =
        policies !== undefined && Object.hasOwn(policies, ref.modelKey)
          ? policies[ref.modelKey]
          : undefined;
      if (
        model === undefined ||
        model.retrieval?.mode === "search_v2" ||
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
  let saved = await deps.conversations.completeSourceEnrichment(
    organizationId,
    conversationId,
    messageId,
    pending,
    blocks,
    guards,
  );
  // Après une recherche coûteuse, ne pas réexécuter en cas de course sur les droits.
  // Le claim exact peut être consommé sans publier de données.
  if (saved === null && pending.search?.claim !== undefined && sources.length > 0) {
    saved = await deps.conversations.completeSourceEnrichment(
      organizationId,
      conversationId,
      messageId,
      pending,
      [{ type: "source_enrichment", contractVersion: 1, status: "empty" }],
      { sources: [], models: [] },
    );
    if (saved !== null) sources.length = 0;
  }
  if (saved !== null) {
    traceDataSource({
      ...trace,
      stage: "source_enrichment",
      durationMs: sourceElapsedMs(startedAt),
      status: sources.length === 0 ? "empty" : "ok",
      count: sources.length,
    });
    return saved;
  }
  // Un concurrent a pu consommer le marqueur. Une configuration changée entre
  // lecture et écriture peut aussi avoir empêché le CAS ; le prochain appel
  // invalidera le plan. Aucun résultat non persisté n'est exposé.
  traceDataSource({
    ...trace,
    stage: "source_enrichment",
    status: "skipped",
    code: "publication_conflict",
    durationMs: sourceElapsedMs(startedAt),
  });
  const latest = await deps.conversations.findMessage(organizationId, messageId);
  if (latest === null || latest.conversationId !== conversationId || latest.role !== "assistant")
    throw new NotFoundError("Message introuvable");
  return latest;
}
