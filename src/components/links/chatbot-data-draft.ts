/**
 * Brouillons de données saisis dans l'étape « Données » du wizard chatbot.
 * Connaissances et liens restent en JSONB dans le brouillon et sont créés à la
 * finalisation (`chatLinkIds: [id]`). Les photos, elles, sont importées
 * immédiatement comme médias temporaires puis finalisées à la création.
 */

import {
  createFicheData,
  listFichesForModel,
  updateFicheData,
  uploadDraftFichePhoto,
} from "@/lib/fiche-data-client";

export type ConnaissanceDraftInput = { titre: string; contenu: string };
export type ConnaissanceDraft = ConnaissanceDraftInput & { id: string };
export type LienDraftInput = { libelle: string; url: string; description: string };
export type LienDraft = LienDraftInput & { id: string };
export type PhotoDraftInput = { fichier: File | null; libelle: string; description: string };
/**
 * Photo du brouillon. En mode wizard, le fichier est importé immédiatement
 * comme média temporaire (`actif = false`, sans portée) et seul `mediaId` est
 * conservé dans l'état sérialisé. `fichier` reste supporté pour les usages
 * hors wizard (import différé à la création).
 */
export type PhotoDraft = {
  id: string;
  libelle: string;
  description: string;
  fichier?: File;
  mediaId?: string;
};
/** Photo sérialisable : le fichier n'est jamais persisté en JSONB. */
export type PersistedPhotoDraft = {
  id: string;
  libelle: string;
  description: string;
  mediaId: string;
};

let draftSequence = 0;

/** Identifiant local stable (clé React), jamais persisté. */
export function nextDraftId(): string {
  draftSequence += 1;
  return `draft-${Date.now()}-${draftSequence}`;
}

export type ChatbotDataDraft = {
  connaissances: ConnaissanceDraft[];
  liens: LienDraft[];
  photos: PhotoDraft[];
};

export type PersistedChatbotDataDraft = {
  connaissances: ConnaissanceDraft[];
  liens: LienDraft[];
  photos: PersistedPhotoDraft[];
};

export const EMPTY_CHATBOT_DATA_DRAFT: ChatbotDataDraft = {
  connaissances: [],
  liens: [],
  photos: [],
};

/** État sérialisable (JSONB) : les `File` ne sont jamais persistés. */
export function serializeChatbotDataDraft(draft: ChatbotDataDraft): PersistedChatbotDataDraft {
  return {
    connaissances: draft.connaissances.map((item) => ({
      id: item.id,
      titre: item.titre,
      contenu: item.contenu,
    })),
    liens: draft.liens.map((item) => ({
      id: item.id,
      libelle: item.libelle,
      url: item.url,
      description: item.description,
    })),
    photos: draft.photos
      .filter((item): item is PhotoDraft & { mediaId: string } => typeof item.mediaId === "string")
      .map((item) => ({
        id: item.id,
        libelle: item.libelle,
        description: item.description,
        mediaId: item.mediaId,
      })),
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Recharge un brouillon sérialisé (tolérant aux états partiels/legacy). */
export function hydrateChatbotDataDraft(input: unknown): ChatbotDataDraft {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return EMPTY_CHATBOT_DATA_DRAFT;
  }
  const source = input as Record<string, unknown>;
  const connaissances = Array.isArray(source.connaissances)
    ? source.connaissances.flatMap((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return [];
        const item = entry as Record<string, unknown>;
        return [
          {
            id: text(item.id) || nextDraftId(),
            titre: text(item.titre),
            contenu: text(item.contenu),
          },
        ];
      })
    : [];
  const liens = Array.isArray(source.liens)
    ? source.liens.flatMap((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return [];
        const item = entry as Record<string, unknown>;
        return [
          {
            id: text(item.id) || nextDraftId(),
            libelle: text(item.libelle),
            url: text(item.url),
            description: text(item.description),
          },
        ];
      })
    : [];
  const photos = Array.isArray(source.photos)
    ? source.photos.flatMap((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return [];
        const item = entry as Record<string, unknown>;
        const mediaId = text(item.mediaId).trim();
        if (mediaId === "") return [];
        return [
          {
            id: text(item.id) || nextDraftId(),
            libelle: text(item.libelle),
            description: text(item.description),
            mediaId,
          },
        ];
      })
    : [];
  return { connaissances, liens, photos };
}

export function chatbotDataDraftCount(draft: ChatbotDataDraft): number {
  return draft.connaissances.length + draft.liens.length + draft.photos.length;
}

/** Validation minimale d'une connaissance brouillon. */
export function validateConnaissanceDraft(input: ConnaissanceDraftInput): string | null {
  if (input.titre.trim() === "") return "Le titre de la connaissance est obligatoire.";
  if (input.titre.trim().length > 120) return "Titre trop long (120 caractères maximum).";
  if (input.contenu.trim() === "") return "Le contenu de la connaissance est obligatoire.";
  return null;
}

/** Validation minimale d'un lien média brouillon. */
export function validateLienDraft(input: LienDraftInput): string | null {
  if (input.libelle.trim() === "") return "Le libellé du lien est obligatoire.";
  if (input.libelle.trim().length > 120) return "Libellé trop long (120 caractères maximum).";
  const url = input.url.trim();
  if (url === "") return "L'URL du lien est obligatoire.";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "L'URL doit commencer par http:// ou https://.";
    }
  } catch {
    return "URL invalide.";
  }
  return null;
}

/** Validation minimale d'une photo brouillon. */
export function validatePhotoDraft(input: PhotoDraftInput): string | null {
  if (input.fichier === null || input.fichier.size === 0) return "Choisissez un fichier image.";
  if (input.libelle.trim() === "") return "Le libellé de la photo est obligatoire.";
  if (input.libelle.trim().length > 120) return "Libellé trop long (120 caractères maximum).";
  return null;
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const json = (await response.json()) as { error?: string };
    return json.error ?? fallback;
  } catch {
    return fallback;
  }
}

export async function checkConnaissanceConflicts(
  items: readonly { titre: string }[],
): Promise<import("@/components/links/connaissance-conflict-types").ConnaissanceConflict[]> {
  const fiches = await listFichesForModel("connaissances");
  const normalize = (value: string) => value.trim().toLocaleLowerCase("fr");
  return items.flatMap((item) => {
    const existing = fiches.find(
      (fiche) => normalize(String(fiche.data.titre ?? "")) === normalize(item.titre),
    );
    if (existing === undefined) return [];
    const ids = existing.chatLinkIds ?? [];
    return [
      {
        titre: item.titre,
        existingId: existing.id,
        existingTitre: String(existing.data.titre ?? item.titre),
        existingContenuPreview: String(existing.data.contenu ?? "").slice(0, 160),
        existingChatLinkIds: ids,
        affectedChatbots: ids.map((id) => ({ id, label: id })),
      },
    ];
  });
}

export type ConnaissanceConflictResolution = {
  titre: string;
  existingId: string;
  existingChatLinkIds: string[];
  action: "update" | "keep";
};

export type SubmitChatbotDataResult = {
  created: number;
  updated: number;
  skipped: string[];
  failures: string[];
  /**
   * Photos temporaires dont la finalisation a échoué : elles ne doivent pas
   * être nettoyées avec le brouillon, pour ne pas perdre le fichier importé.
   */
  failedPhotoMediaIds: string[];
};

/**
 * Persiste les brouillons en les rattachant au chatbot créé.
 * Un échec n'interrompt pas les autres ajouts : les erreurs sont accumulées
 * pour être signalées sans perdre le chatbot déjà créé.
 */
export async function submitChatbotDataDraft(
  draft: ChatbotDataDraft,
  chatLinkId: string,
  conflictResolutions: readonly ConnaissanceConflictResolution[] = [],
): Promise<SubmitChatbotDataResult> {
  const failures: string[] = [];
  const skipped: string[] = [];
  const failedPhotoMediaIds: string[] = [];
  let created = 0;
  let updated = 0;
  const chatLinkIds = [chatLinkId];
  const resolutions = new Map(
    conflictResolutions.map((resolution) => [
      resolution.titre.trim().toLocaleLowerCase("fr"),
      resolution,
    ]),
  );

  for (const connaissance of draft.connaissances) {
    try {
      const conflict = resolutions.get(connaissance.titre.trim().toLocaleLowerCase("fr"));
      if (conflict?.action === "keep") {
        skipped.push(connaissance.titre.trim());
        continue;
      }
      if (conflict?.action === "update") {
        const scope =
          conflict.existingChatLinkIds.length === 0
            ? undefined
            : [...new Set([...conflict.existingChatLinkIds, chatLinkId])];
        await updateFicheData(conflict.existingId, {
          data: { titre: connaissance.titre.trim(), contenu: connaissance.contenu.trim() },
          ...(scope === undefined ? {} : { scopeMode: "restricted", chatLinkIds: scope }),
        });
        updated += 1;
        continue;
      }
      await createFicheData(
        "connaissances",
        {
          titre: connaissance.titre.trim(),
          contenu: connaissance.contenu.trim(),
        },
        chatLinkIds,
      );
      created += 1;
    } catch {
      failures.push(`Connaissance « ${connaissance.titre.trim()} » : erreur réseau`);
    }
  }

  for (const lien of draft.liens) {
    try {
      await createFicheData(
        "liens",
        {
          libelle: lien.libelle.trim(),
          description: lien.description.trim(),
          url: lien.url.trim(),
        },
        chatLinkIds,
      );
      created += 1;
    } catch {
      failures.push(`Lien « ${lien.libelle.trim()} » : erreur réseau`);
    }
  }

  for (const photo of draft.photos) {
    const label = photo.libelle.trim();
    try {
      if (photo.mediaId !== undefined) {
        // Photo déjà importée en média temporaire : on la finalise en la
        // rattachant au chatbot et en l'activant. Un retry couvre un incident
        // réseau transitoire ; un échec définitif est signalé explicitement.
        try {
          await updateFicheData(photo.mediaId, {
            scopeMode: "restricted",
            chatLinkIds,
            archivee: false,
          });
        } catch {
          failedPhotoMediaIds.push(photo.mediaId);
          failures.push(`Photo « ${label} » : finalisation impossible`);
          continue;
        }
        created += 1;
        continue;
      }
      if (photo.fichier === undefined) {
        failures.push(`Photo « ${label} » : fichier introuvable`);
        continue;
      }
      await uploadDraftFichePhoto({
        fichier: photo.fichier,
        libelle: label,
        description: photo.description.trim(),
      });
      created += 1;
    } catch {
      failures.push(`Photo « ${label} » : erreur réseau`);
    }
  }

  return { created, updated, skipped, failures, failedPhotoMediaIds };
}

/**
 * Données proposées à la sélection : globales + (édition seulement) celles déjà
 * scopées au chatbot courant. Les données scopées à un autre chatbot ne sont
 * jamais proposées, pour éviter un partage silencieux.
 */
export function selectableDataForChatbot<T extends { chatLinkIds: string[] }>(
  items: T[],
  chatLinkId?: string | null,
): T[] {
  const current = chatLinkId?.trim() ?? "";
  return items.filter(
    (item) =>
      item.chatLinkIds.length === 0 || (current !== "" && item.chatLinkIds.includes(current)),
  );
}
