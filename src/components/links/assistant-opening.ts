import { channelsForLink } from "@/domain/entities/chat";
import type { ChatLinkRow } from "./types";

export type AssistantOpening =
  | { kind: "internal"; href: string }
  | { kind: "public"; href: string }
  | { kind: "none" };

/**
 * Destination unique d'ouverture/aperçu d'un projet.
 * Un assistant interne reste interne même si son canal page est désactivé :
 * la décision ne dépend jamais de l'état d'activation du canal.
 */
export function assistantOpeningFor(link: ChatLinkRow): AssistantOpening {
  const channels = channelsForLink(link);
  const opensInternalAssistant =
    link.type === "specifique" || channels.page.identificationMode === "internal";
  if (opensInternalAssistant) {
    return { kind: "internal", href: `/assistants/${link.id}` };
  }
  if (link.url !== null) {
    return { kind: "public", href: link.url };
  }
  return { kind: "none" };
}
