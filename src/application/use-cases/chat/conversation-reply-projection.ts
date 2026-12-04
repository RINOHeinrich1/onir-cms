import { type ConversationSource, conversationSourcesBlock } from "@/domain/conversation-sources";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { PendingSourceEnrichment } from "@/domain/source-enrichment";
import type { MessageBlock } from "@/domain/tool-blocks";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import type { ReplySourceCandidate } from "./final-source-selection";
import type { LegacyMedia, LegacySourceProjection } from "./legacy-source-projection";

/** Les détails de transport ne sont pas nécessaires à la décision de sélection. */
export type ProjectedReplyCandidate = ReplySourceCandidate & {
  source: ConversationSource | null;
  connaissances: ConnaissanceRef[];
  medias: LegacyMedia[];
};

export function projectReplyCandidate(
  ref: string,
  source: ConversationSource | null,
  legacy: Pick<LegacySourceProjection, "connaissances" | "medias">,
  allowDeferred = false,
): ProjectedReplyCandidate {
  return {
    ref,
    source,
    presentable: source !== null || legacy.medias.length > 0,
    ...(allowDeferred && source !== null && legacy.medias.length === 0 ? { deferable: true } : {}),
    connaissances: legacy.connaissances,
    medias: legacy.medias,
  };
}

/** Les anciens formats sont dérivés de la même sélection, sans deuxième recherche. */
export function projectFinalSourceSelection(
  reply: {
    used: readonly ProjectedReplyCandidate[];
    presented: readonly ProjectedReplyCandidate[];
    deferred?: readonly ProjectedReplyCandidate[];
  },
  configId?: string,
): LegacySourceProjection {
  const used = new Set(reply.used.map((candidate) => candidate.ref));
  const requested = new Set(reply.deferred?.map((candidate) => candidate.ref) ?? []);
  const deferred =
    configId === undefined
      ? []
      : reply.presented.filter(
          (candidate) =>
            requested.has(candidate.ref) &&
            !used.has(candidate.ref) &&
            candidate.deferable === true &&
            candidate.source !== null &&
            candidate.medias.length === 0,
        );
  const deferredRefs = new Set(deferred.map((candidate) => candidate.ref));
  const sources = reply.presented
    .filter((candidate) => !deferredRefs.has(candidate.ref))
    .flatMap((candidate) => (candidate.source === null ? [] : [candidate.source]));
  const connaissances = reply.used.flatMap((candidate) => candidate.connaissances);
  const medias = reply.presented.flatMap((candidate) => candidate.medias);
  const blocks: MessageBlock[] = sources.length === 0 ? [] : [conversationSourcesBlock(sources)];
  if (configId !== undefined && deferred.length > 0) {
    const pending: PendingSourceEnrichment = {
      type: "source_enrichment",
      contractVersion: 1,
      status: "pending",
      configId,
      refs: deferred.flatMap(({ source }) =>
        source === null
          ? []
          : [
              {
                id: source.id,
                modelKey: source.modelKey,
                digest: sourceResourceDigest(JSON.stringify(source)),
              },
            ],
      ),
    };
    blocks.push(pending);
  }
  return {
    connaissances: [...new Map(connaissances.map((entry) => [entry.ref, entry])).values()],
    medias: [...new Map(medias.map((entry) => [entry.id, entry])).values()],
    blocks,
  };
}
