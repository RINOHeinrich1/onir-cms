import {
  type ConversationSource,
  conversationSourcesBlock,
  isExternalSourceUrl,
} from "@/domain/conversation-sources";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { Media } from "@/domain/entities/media";
import { ficheResourceForField, isNewFicheResourceKey } from "@/domain/fiche-resource";
import type { MessageBlock } from "@/domain/tool-blocks";
import {
  type SourceResourceAccess,
  signedSourceResourceUrl,
} from "@/lib/conversation-source-token";
import { signedMediaUrl } from "@/lib/media-token";
import { sourceResourceDigest } from "@/lib/source-resource-digest";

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

/** Métadonnées de transport réservées à l'adaptateur, pas au moteur métier. */
export type LegacyMedia = Media & { sourceAccess?: SourceResourceAccess };

export type LegacySourceProjection = {
  connaissances: ConnaissanceRef[];
  medias: LegacyMedia[];
  blocks: MessageBlock[];
};

export function projectLegacySources(
  retrieved: readonly {
    fiche: Fiche;
    model: FicheCollecte;
    publicFields?: string[];
    explicitPolicy?: boolean;
  }[],
  sources: ConversationSource[],
  organizationId: string,
  linkId: string,
): LegacySourceProjection {
  const connaissances: ConnaissanceRef[] = [];
  const medias: LegacyMedia[] = [];
  for (const { fiche, model, publicFields, explicitPolicy } of retrieved) {
    const visibleFiche =
      publicFields === undefined
        ? fiche
        : {
            ...fiche,
            data: Object.fromEntries(
              Object.entries(fiche.data).filter(([key]) => publicFields.includes(key)),
            ),
          };
    if (model.key === "connaissances") {
      if (explicitPolicy === true && !publicFields?.includes("titre")) continue;
      connaissances.push({
        ref: fiche.legacyId ?? fiche.id,
        titre:
          publicFields === undefined
            ? titleFor(fiche, model)
            : typeof visibleFiche.data.titre === "string" && visibleFiche.data.titre.trim() !== ""
              ? visibleFiche.data.titre.trim()
              : model.label,
      });
    } else if (model.key === "photos" || model.key === "liens") {
      const media: LegacyMedia = toMedia(visibleFiche, model, organizationId);
      if (publicFields !== undefined) {
        if (!publicFields.includes(media.type === "photo" ? "fichier" : "url")) continue;
        if (!publicFields.includes("libelle") || typeof visibleFiche.data.libelle !== "string") {
          media.libelle = model.label;
        }
        if (!publicFields.includes("description")) media.description = "";
      }
      if (explicitPolicy === true && media.type === "photo") {
        const key = ficheResourceForField(media.fichier, organizationId, "image")?.key ?? null;
        if (key === null) continue;
        media.sourceAccess = {
          organizationId,
          linkId,
          sourceId: fiche.id,
          modelKey: model.key,
          fieldKey: "fichier",
          digest: sourceResourceDigest(key),
          ...(isNewFicheResourceKey(key) ? { locator: "fichier" } : {}),
        };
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
    blocks: sources.length === 0 ? [] : [conversationSourcesBlock(sources)],
  };
}

/** Compatibilité de transport : ne déclenche aucune recherche. */
export function toLegacyMessageMedia(
  media: LegacyMedia,
  organizationId: string,
): { id: string; type: "photo" | "lien"; libelle: string; url: string; mime: string | null } {
  return {
    id: media.id,
    type: media.type,
    libelle: media.libelle,
    url:
      media.type === "photo"
        ? media.sourceAccess === undefined
          ? signedMediaUrl(media.id, organizationId)
          : signedSourceResourceUrl(media.sourceAccess)
        : (media.url ?? ""),
    mime: media.mime,
  };
}
