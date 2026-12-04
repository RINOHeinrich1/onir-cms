import {
  CONVERSATION_SOURCE_VERSION,
  type ConversationSource,
  isExternalSourceUrl,
} from "@/domain/conversation-sources";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { Media } from "@/domain/entities/media";
import type { MessageBlock } from "@/domain/tool-blocks";

// Adaptateur de compatibilité uniquement ; aucune nouvelle récupération.
function titleFor(fiche: Fiche, model: FicheCollecte): string {
  for (const key of ["titre", "libelle", "nom", "description"]) {
    const value = fiche.data[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  const first = model.fields.find((field) => {
    const value = fiche.data[field.name];
    return typeof value === "string" && value.trim() !== "";
  });
  return first === undefined
    ? `Fiche ${fiche.id.slice(0, 8)}`
    : String(fiche.data[first.name]).trim();
}

function toMedia(fiche: Fiche, model: FicheCollecte, organizationId: string): Media {
  const type = model.key === "photos" ? "photo" : "lien";
  return {
    id: fiche.legacyId ?? fiche.id,
    organizationId,
    modelKey: model.key,
    ficheId: fiche.id,
    type,
    libelle: typeof fiche.data.libelle === "string" ? fiche.data.libelle : titleFor(fiche, model),
    description: typeof fiche.data.description === "string" ? fiche.data.description : "",
    chatLinkIds: fiche.chatLinkIds ?? [],
    actif: true,
    fichier: typeof fiche.data.fichier === "string" ? fiche.data.fichier : null,
    mime: typeof fiche.data.mime === "string" ? fiche.data.mime : null,
    sizeBytes: typeof fiche.data.sizeBytes === "number" ? fiche.data.sizeBytes : null,
    url: type === "lien" && typeof fiche.data.url === "string" ? fiche.data.url : null,
    createdBy: fiche.createdBy,
    createdAt: fiche.createdAt,
    updatedAt: fiche.createdAt,
  };
}

export type LegacySourceProjection = {
  connaissances: ConnaissanceRef[];
  medias: Media[];
  blocks: MessageBlock[];
};

export function projectLegacySources(
  retrieved: readonly { fiche: Fiche; model: FicheCollecte; publicFields?: string[] }[],
  sources: ConversationSource[],
  organizationId: string,
): LegacySourceProjection {
  const connaissances: ConnaissanceRef[] = [];
  const medias: Media[] = [];
  for (const { fiche, model, publicFields } of retrieved) {
    if (model.key === "connaissances") {
      connaissances.push({
        ref: fiche.legacyId ?? fiche.id,
        titre:
          publicFields === undefined || publicFields.includes("titre")
            ? titleFor(fiche, model)
            : model.label,
      });
    } else if (model.key === "photos" || model.key === "liens") {
      const media = toMedia(fiche, model, organizationId);
      if (publicFields !== undefined) {
        if (!publicFields.includes(media.type === "photo" ? "fichier" : "url")) continue;
        if (!publicFields.includes("libelle")) media.libelle = model.label;
        if (!publicFields.includes("description")) media.description = "";
      }
      if (
        media.type === "photo"
          ? media.fichier !== null
          : media.url !== null && isExternalSourceUrl(media.url)
      )
        medias.push(media);
    }
  }
  return {
    connaissances,
    medias,
    blocks:
      sources.length === 0
        ? []
        : [{ type: "conversation_sources", contractVersion: CONVERSATION_SOURCE_VERSION, sources }],
  };
}
