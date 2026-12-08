import { createFicheData, listFichesForModel, updateFicheData } from "@/lib/fiche-data-client";

export type DraftRecord = {
  id: string;
  modelKey: string;
  data: Record<string, unknown>;
  ficheId?: string;
};
export type ChatbotDataDraft = { records: DraftRecord[] };
export const EMPTY_CHATBOT_DATA_DRAFT: ChatbotDataDraft = { records: [] };
let sequence = 0;
export function nextDraftId(): string {
  return `draft-${Date.now()}-${++sequence}`;
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
export function hydrateChatbotDataDraft(input: unknown): ChatbotDataDraft {
  const source = record(input);
  if (!source) return EMPTY_CHATBOT_DATA_DRAFT;
  if (Array.isArray(source.records)) {
    return {
      records: source.records.flatMap((entry): DraftRecord[] => {
        const item = record(entry);
        if (!item || !text(item.modelKey).trim() || !record(item.data)) return [];
        const ficheId = text(item.ficheId).trim();
        return [
          {
            id: text(item.id) || nextDraftId(),
            modelKey: text(item.modelKey),
            data: record(item.data) ?? {},
            ...(ficheId ? { ficheId } : {}),
          },
        ];
      }),
    };
  }
  // Compatibilité de lecture uniquement pour les brouillons déjà enregistrés.
  const records: DraftRecord[] = [];
  for (const key of ["connaissances", "liens", "photos"] as const) {
    const items = source[key];
    if (!Array.isArray(items)) continue;
    for (const entry of items) {
      const item = record(entry);
      if (!item) continue;
      const id = text(item.id) || nextDraftId();
      if (key === "connaissances")
        records.push({
          id,
          modelKey: key,
          data: { titre: text(item.titre), contenu: text(item.contenu) },
        });
      if (key === "liens")
        records.push({
          id,
          modelKey: key,
          data: {
            libelle: text(item.libelle),
            url: text(item.url),
            description: text(item.description),
          },
        });
      if (key === "photos" && text(item.mediaId).trim())
        records.push({
          id,
          modelKey: key,
          ficheId: text(item.mediaId).trim(),
          data: { libelle: text(item.libelle), description: text(item.description) },
        });
    }
  }
  return { records };
}
export function serializeChatbotDataDraft(draft: ChatbotDataDraft): ChatbotDataDraft {
  return {
    records: draft.records.map(({ id, modelKey, data, ficheId }) => ({
      id,
      modelKey,
      data,
      ...(ficheId ? { ficheId } : {}),
    })),
  };
}
export function chatbotDataDraftCount(draft: ChatbotDataDraft): number {
  return draft.records.length;
}
/** La résolution de doublons par titre reste une fonctionnalité de présentation existante. */
export function knowledgeDraftItems(
  draft: ChatbotDataDraft,
): Array<{ titre: string; contenu: string }> {
  return draft.records
    .filter((item) => item.modelKey === "connaissances")
    .map((item) => ({ titre: text(item.data.titre), contenu: text(item.data.contenu) }));
}
export function draftRecordLabel(item: DraftRecord): string {
  return (
    Object.values(item.data).find(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    ) ?? item.modelKey
  );
}

export async function checkConnaissanceConflicts(
  items: readonly { titre: string }[],
): Promise<import("@/components/links/connaissance-conflict-types").ConnaissanceConflict[]> {
  const fiches = await listFichesForModel("connaissances");
  const normalize = (value: string) => value.trim().toLocaleLowerCase("fr");
  return items.flatMap((item) => {
    const existing = fiches.find(
      (fiche) =>
        !fiche.archivee && normalize(String(fiche.data.titre ?? "")) === normalize(item.titre),
    );
    if (existing === undefined) return [];
    const ids = existing.chatLinkIds ?? [];
    return [
      {
        titre: item.titre,
        existingId: existing.id,
        existingTitre: String(existing.data.titre ?? item.titre),
        existingContenuPreview: String(existing.data.contenu ?? "").slice(0, 180),
        existingChatLinkIds: ids,
        affectedChatbots: [],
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
  failedFicheIds: string[];
};
export async function submitChatbotDataDraft(
  draft: ChatbotDataDraft,
  chatLinkId: string,
  conflictResolutions: readonly ConnaissanceConflictResolution[] = [],
): Promise<SubmitChatbotDataResult> {
  const result: SubmitChatbotDataResult = {
    created: 0,
    updated: 0,
    skipped: [],
    failures: [],
    failedFicheIds: [],
  };
  const resolutions = new Map(
    conflictResolutions.map((r) => [r.titre.trim().toLocaleLowerCase("fr"), r]),
  );
  for (const item of draft.records) {
    const label = draftRecordLabel(item);
    try {
      const conflict =
        item.modelKey === "connaissances"
          ? resolutions.get(text(item.data.titre).trim().toLocaleLowerCase("fr"))
          : undefined;
      if (conflict?.action === "keep") {
        result.skipped.push(label);
        continue;
      }
      if (conflict?.action === "update") {
        const scope =
          conflict.existingChatLinkIds.length === 0
            ? undefined
            : [...new Set([...conflict.existingChatLinkIds, chatLinkId])];
        await updateFicheData(conflict.existingId, {
          data: item.data,
          ...(scope === undefined ? {} : { scopeMode: "restricted", chatLinkIds: scope }),
        });
        result.updated++;
      } else if (item.ficheId !== undefined) {
        await updateFicheData(item.ficheId, {
          scopeMode: "restricted",
          chatLinkIds: [chatLinkId],
          archivee: false,
        });
        result.created++;
      } else {
        await createFicheData(item.modelKey, item.data, [chatLinkId]);
        result.created++;
      }
    } catch {
      if (item.ficheId !== undefined) result.failedFicheIds.push(item.ficheId);
      result.failures.push(`Fiche « ${label} » (${item.modelKey}) : enregistrement impossible`);
    }
  }
  return result;
}
