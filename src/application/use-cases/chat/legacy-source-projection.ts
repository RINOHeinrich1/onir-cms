import {
  type ConversationSource,
  conversationSourcesBlock,
  isExternalSourceUrl,
} from "@/domain/conversation-sources";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { ficheResourceForField, isNewFicheResourceKey } from "@/domain/fiche-resource";
import type { MessageBlock } from "@/domain/tool-blocks";
import {
  type SourceResourceAccess,
  signedSourceResourceUrl,
} from "@/lib/conversation-source-token";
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

/** Projection de compatibilité, sans entité média ni accès au stockage. */
export type LegacyMedia = {
  id: string;
  libelle: string;
  description: string;
  mime: string | null;
} & (
  | { type: "photo"; sourceAccess: SourceResourceAccess }
  | { type: "lien"; url: string; sourceAccess?: never }
);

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
      const photo = model.key === "photos";
      const fieldKey = photo ? "fichier" : "url";
      if (publicFields !== undefined && !publicFields.includes(fieldKey)) continue;
      const base = {
        id: fiche.legacyId ?? fiche.id,
        libelle:
          typeof visibleFiche.data.libelle === "string"
            ? visibleFiche.data.libelle
            : publicFields === undefined
              ? titleFor(fiche, model)
              : model.label,
        description:
          typeof visibleFiche.data.description === "string" ? visibleFiche.data.description : "",
      };
      if (photo) {
        // Sans champ public, la route générique refuserait la capacité. Ne pas
        // fabriquer une URL vers l'ancien endpoint supprimé, ni élargir les droits.
        if (!publicFields?.includes(fieldKey)) continue;
        const resource = ficheResourceForField(visibleFiche.data.fichier, organizationId, "image");
        if (resource === null) continue;
        medias.push({
          ...base,
          type: "photo",
          mime: resource.mime,
          sourceAccess: {
            organizationId,
            linkId,
            sourceId: fiche.id,
            modelKey: model.key,
            fieldKey,
            digest: sourceResourceDigest(resource.key),
            ...(isNewFicheResourceKey(resource.key) ? { locator: fieldKey } : {}),
          },
        });
      } else {
        const url = visibleFiche.data.url;
        if (typeof url !== "string" || !isExternalSourceUrl(url)) continue;
        medias.push({
          ...base,
          type: "lien",
          url,
          mime: typeof visibleFiche.data.mime === "string" ? visibleFiche.data.mime : null,
        });
      }
    }
  }
  return {
    connaissances,
    medias,
    blocks: sources.length === 0 ? [] : [conversationSourcesBlock(sources)],
  };
}

/** Compatibilité de transport : ne déclenche aucune recherche. */
export function toLegacyMessageMedia(media: LegacyMedia): {
  id: string;
  type: "photo" | "lien";
  libelle: string;
  url: string;
  mime: string | null;
} {
  return {
    id: media.id,
    type: media.type,
    libelle: media.libelle,
    url: media.type === "photo" ? signedSourceResourceUrl(media.sourceAccess) : media.url,
    mime: media.mime,
  };
}
