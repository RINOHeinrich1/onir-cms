import { ValidationError } from "@/application/errors";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import type { ChatLink } from "@/domain/entities/chat";
import { type ChatbotConfig, defaultChatbotDataSelection } from "@/domain/entities/chatbot-config";
import type { ChatbotModelSource } from "@/domain/entities/chatbot-information";
import type { Connaissance } from "@/domain/entities/connaissance";
import type { Media, TypeMedia } from "@/domain/entities/media";

type LinkScope = Pick<ChatLink, "id">;

function selectedIncludes<T extends { id: string; chatLinkIds: string[] }>(
  items: T[],
  chatLinkId: string,
  globalIds: string[],
): T[] {
  const selected = new Set(globalIds);
  return items.filter(
    (item) =>
      item.chatLinkIds.includes(chatLinkId) ||
      (item.chatLinkIds.length === 0 && selected.has(item.id)),
  );
}

type ModelSourceKey = "connaissances" | "photos" | "liens";

function modelScope(
  config: ChatbotConfig | null,
  key: ModelSourceKey,
): ChatbotModelSource | undefined {
  return config?.informationSources?.modelSources?.[key];
}

function scopedSelection(
  selection: ReturnType<typeof requireSelection>,
  scope: ChatbotModelSource | undefined,
): ReturnType<typeof requireSelection> {
  if (scope === undefined || scope.mode !== "selected") return selection;
  return {
    ...selection,
    mode: "selected",
    ficheIds: scope.ficheIds,
  };
}

function keepsModel<T extends { modelKey?: string; ficheId?: string }>(
  item: T,
  scope: ChatbotModelSource | undefined,
  key: ModelSourceKey,
): boolean {
  if (scope === undefined) return true;
  if (!scope.enabled) return false;
  if (item.modelKey !== undefined && item.modelKey !== key) return false;
  if (scope.mode === "selected") {
    const selected = new Set(scope.ficheIds);
    if (item.ficheId === undefined || !selected.has(item.ficheId)) return false;
  }
  return true;
}

function requireSelection(config: ChatbotConfig | null) {
  if (config === null) {
    throw new ValidationError("Configuration chatbot requise");
  }
  return config.dataSelection ?? defaultChatbotDataSelection();
}

/**
 * Connaissances actives utilisables par le runtime d'un chatbot.
 * - `all` : globales + connaissances déjà scopées à ce chatbot.
 * - `selected` : globales explicitement sélectionnées + connaissances scopées.
 * Le runtime exige une configuration : les liens sans configuration sont refusés.
 */
export async function listRuntimeConnaissances(
  deps: { connaissances: ConnaissanceRepository },
  organizationId: string,
  link: LinkScope,
  config: ChatbotConfig | null,
): Promise<Connaissance[]> {
  const scope = modelScope(config, "connaissances");
  if (scope !== undefined && !scope.enabled) return [];
  const selection = scopedSelection(requireSelection(config), scope);
  let items: Connaissance[] = [];
  if (selection.mode === "all") {
    items = (await deps.connaissances.listActivesForChatLink?.(organizationId, link.id)) ?? [];
  } else if (selection.mode === "selected") {
    const ids = [...selection.connaissanceIds, ...(selection.ficheIds ?? [])];
    if (deps.connaissances.listActivesForChatLinkSelection !== undefined) {
      items = await deps.connaissances.listActivesForChatLinkSelection(
        organizationId,
        link.id,
        ids,
      );
    } else {
      const all =
        (await deps.connaissances.listActivesForChatLink?.(organizationId, link.id)) ?? [];
      items = selectedIncludes(all, link.id, ids);
    }
  }
  return items.filter((item) => keepsModel(item, scope, "connaissances"));
}

/**
 * Médias actifs utilisables par le runtime d'un chatbot.
 * Même contrat de sélection que les connaissances, par nature de média.
 */
export async function listRuntimeMedias(
  deps: { medias: MediaRepository },
  organizationId: string,
  link: LinkScope,
  type: TypeMedia,
  config: ChatbotConfig | null,
): Promise<Media[]> {
  const key: ModelSourceKey = type === "photo" ? "photos" : "liens";
  const scope = modelScope(config, key);
  if (scope !== undefined && !scope.enabled) return [];
  const selection = scopedSelection(requireSelection(config), scope);
  let items: Media[] = [];
  if (selection.mode === "all") {
    items = (await deps.medias.listActivesByTypeForChatLink?.(organizationId, type, link.id)) ?? [];
  } else if (selection.mode === "selected") {
    const ids = [...selection.mediaIds, ...(selection.ficheIds ?? [])];
    if (deps.medias.listActivesByTypeForChatLinkSelection !== undefined) {
      items = await deps.medias.listActivesByTypeForChatLinkSelection(
        organizationId,
        type,
        link.id,
        ids,
      );
    } else {
      const all =
        (await deps.medias.listActivesByTypeForChatLink?.(organizationId, type, link.id)) ?? [];
      items = selectedIncludes(all, link.id, ids);
    }
  }
  return items.filter((item) => keepsModel(item, scope, key));
}
