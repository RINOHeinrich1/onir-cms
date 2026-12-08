import type { ChatLinkSources } from "@/domain/entities/chat";
import type { ChatbotDataSelection } from "@/domain/entities/chatbot-config";
import type {
  ChatbotDataSource,
  ChatbotDataSources,
  ChatbotInformationSources,
  ChatbotModelSources,
} from "@/domain/entities/chatbot-information";

/** Compatibility projection only. A historical snapshot is not migrated until an explicit edit. */
export function legacySourcesForEditor(input: {
  sources: ChatLinkSources;
  selection: ChatbotDataSelection;
  mediaSelection: ChatbotDataSelection;
  modelSources?: ChatbotModelSources | undefined;
  information?: ChatbotInformationSources | undefined;
}): ChatbotDataSources {
  const { sources, selection, mediaSelection, information } = input;
  const models: Record<string, ChatbotDataSource> = {};
  for (const key of ["connaissances", "photos", "liens"] as const) {
    const knowledge = key === "connaissances";
    const legacySelection = knowledge
      ? information?.connaissances.selection
      : information?.medias.selection;
    const fallback = knowledge ? selection : mediaSelection;
    const enabled = knowledge
      ? (information?.connaissances.enabled ?? sources.connaissances)
      : information !== undefined
        ? information.medias.enabled &&
          information.medias.types.includes(key === "photos" ? "photo" : "lien")
        : key === "photos"
          ? sources.phototheque
          : sources.lien;
    const restriction = input.modelSources?.[key];
    const mode =
      restriction?.mode === "selected" ? "selected" : (legacySelection?.mode ?? fallback.mode);
    const ficheIds =
      restriction?.mode === "selected"
        ? restriction.ficheIds
        : (legacySelection?.ids ?? (knowledge ? fallback.connaissanceIds : fallback.mediaIds));
    models[key] = {
      enabled: enabled && restriction?.enabled !== false,
      mode,
      ficheIds: [...new Set(ficheIds)],
      fieldUsage: knowledge
        ? { titre: "context", contenu: "context" }
        : key === "photos"
          ? {
              libelle: "context_and_source",
              description: "context_and_source",
              fichier: "context_and_source",
            }
          : {
              libelle: "context_and_source",
              description: "context_and_source",
              url: "context_and_source",
            },
    };
  }
  return { models };
}

/** A selected-empty model remains selected-empty. Never fall back to the historical flags. */
export function hasDraftInformationSource(
  dataSources: ChatbotDataSources | undefined,
  legacyEnabled: boolean,
): boolean {
  return dataSources === undefined
    ? legacyEnabled
    : Object.values(dataSources.models).some((source) => source.enabled);
}

/** Old IDs can still be present in migrated configurations. Remove both aliases on deselection. */
export function toggleDraftFicheId(
  ids: readonly string[],
  fiche: { id: string; legacyId?: string | null | undefined },
): string[] {
  const matches = (id: string) => id === fiche.id || id === fiche.legacyId;
  return ids.some(matches) ? ids.filter((id) => !matches(id)) : [...ids, fiche.id];
}
