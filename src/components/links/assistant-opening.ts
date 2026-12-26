import { channelsForLink } from "@/domain/entities/chat";
import type { ChatLinkRow } from "./types";

export type AssistantNature = "internal" | "public";

export type AssistantAvailability =
  | { state: "available"; href: string }
  | { state: "internal-disabled" }
  | { state: "missing-url" };

export type AssistantOpening = {
  nature: AssistantNature;
  availability: AssistantAvailability;
};

/**
 * Décision unique d'ouverture/aperçu d'un projet.
 * La nature du projet (assistant interne vs lien public/spécifique) est
 * indépendante de sa disponibilité : un assistant interne désactivé ne doit
 * jamais retomber sur une URL publique ni être régénéré.
 */
export function assistantOpeningFor(link: ChatLinkRow): AssistantOpening {
  const channels = channelsForLink(link);
  if (channels.page.identificationMode === "internal") {
    return channels.page.enabled
      ? {
          nature: "internal",
          availability: { state: "available", href: `/assistants/${link.id}` },
        }
      : { nature: "internal", availability: { state: "internal-disabled" } };
  }
  if (link.url !== null) {
    return { nature: "public", availability: { state: "available", href: link.url } };
  }
  return { nature: "public", availability: { state: "missing-url" } };
}
