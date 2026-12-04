import {
  CONVERSATION_SOURCE_VERSION,
  type ConversationSource,
} from "@/domain/conversation-sources";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { MessageBlock } from "@/domain/tool-blocks";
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
): ProjectedReplyCandidate {
  return {
    ref,
    source,
    presentable: source !== null || legacy.medias.length > 0,
    connaissances: legacy.connaissances,
    medias: legacy.medias,
  };
}

/** Les anciens formats sont dérivés de la même sélection, sans deuxième recherche. */
export function projectFinalSourceSelection(reply: {
  used: readonly ProjectedReplyCandidate[];
  presented: readonly ProjectedReplyCandidate[];
}): LegacySourceProjection {
  const sources = reply.presented.flatMap((candidate) =>
    candidate.source === null ? [] : [candidate.source],
  );
  const connaissances = reply.used.flatMap((candidate) => candidate.connaissances);
  const medias = reply.presented.flatMap((candidate) => candidate.medias);
  const blocks: MessageBlock[] =
    sources.length === 0
      ? []
      : [{ type: "conversation_sources", contractVersion: CONVERSATION_SOURCE_VERSION, sources }];
  return {
    connaissances: [...new Map(connaissances.map((entry) => [entry.ref, entry])).values()],
    medias: [...new Map(medias.map((entry) => [entry.id, entry])).values()],
    blocks,
  };
}
