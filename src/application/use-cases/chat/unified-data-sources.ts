import type { AiClient } from "@/application/ports/ai-client";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { RecordAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { withAiUsage } from "@/application/use-cases/ai/with-ai-usage";
import { parseRetrieval } from "@/application/use-cases/fiches/retrieval/model-retrieval";
import { retrieveFicheIds } from "@/application/use-cases/fiches/retrieval/retrieve-fiches";
import { searchFicheIdsByIndex } from "@/application/use-cases/fiches/retrieval/search-fiches-by-index";
import type { ChatLink } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { ChatbotDataSources } from "@/domain/entities/chatbot-information";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { Media } from "@/domain/entities/media";
import type { MessageBlock } from "@/domain/tool-blocks";
import { signedMediaUrl } from "@/lib/media-token";

export type UnifiedDataSourcesResult = {
  context: string;
  connaissances: ConnaissanceRef[];
  medias: Media[];
  blocks: MessageBlock[];
};

export function hasUnifiedDataSources(config: ChatbotConfig | null): boolean {
  const dataSources = config?.informationSources?.dataSources;
  return (
    dataSources !== undefined && Object.values(dataSources.models).some((entry) => entry.enabled)
  );
}

function valuesFor(fiche: Fiche, model: FicheCollecte): Record<string, string[]> {
  const values: Record<string, string[]> = {};
  for (const field of model.fields) {
    const raw = fiche.data[field.name];
    if (typeof raw === "string" && raw.trim() !== "") values[field.name] = [raw];
    else if (typeof raw === "number") values[field.name] = [String(raw)];
    else if (Array.isArray(raw)) {
      const list = raw.filter((entry): entry is string => typeof entry === "string");
      if (list.length > 0) values[field.name] = list;
    }
  }
  for (const key of ["titre", "libelle", "description", "url", "contenu"]) {
    const raw = fiche.data[key];
    if (typeof raw === "string" && raw.trim() !== "" && values[key] === undefined) {
      values[key] = [raw];
    }
  }
  return values;
}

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

/** Exécute les sources unifiées : tous les modèles sélectionnés. */
export async function executeUnifiedDataSources(input: {
  deps: { fiches?: FicheRepository; ficheCollectes?: FicheCollecteRepository };
  organizationId: string;
  link: ChatLink;
  config: ChatbotConfig;
  question: string;
  ai: AiClient;
  recordUsage: RecordAiUsage;
}): Promise<UnifiedDataSourcesResult> {
  const dataSources: ChatbotDataSources | undefined = input.config.informationSources?.dataSources;
  if (dataSources === undefined || input.deps.fiches === undefined) {
    return { context: "", connaissances: [], medias: [], blocks: [] };
  }
  const models =
    input.deps.ficheCollectes === undefined
      ? []
      : await input.deps.ficheCollectes.list(input.organizationId);
  const selectedModels = models.filter((model) => dataSources.models[model.key]?.enabled === true);
  const contexts: string[] = [];
  const connaissances: ConnaissanceRef[] = [];
  const medias: Media[] = [];

  for (const model of selectedModels) {
    const source = dataSources.models[model.key];
    if (source === undefined) continue;
    const ficheIds = source.mode === "selected" ? source.ficheIds : null;
    if (source.mode === "selected" && ficheIds !== null && ficheIds.length === 0) continue;
    const fiches = await input.deps.fiches.listForModelRuntime?.(
      input.organizationId,
      input.link.id,
      model.key,
      ficheIds,
    );
    if (fiches === undefined || fiches.length === 0) continue;
    const retrieval = parseRetrieval(model.retrieval) ?? {
      mode: "index" as const,
      indexFields: [{ name: "titre", label: "Titre" }],
      maxCandidates: 40,
      maxResults: 5,
    };
    const question = input.question.trim();
    const candidates = fiches.map((fiche) => ({
      id: fiche.id,
      values: valuesFor(fiche, model),
    }));
    const result = await retrieveFicheIds({
      mode: retrieval.mode,
      search: async () =>
        searchFicheIdsByIndex({
          question,
          candidates,
          fields: retrieval.indexFields,
          maxCandidates: retrieval.maxCandidates ?? 40,
          maxResults: retrieval.maxResults ?? 5,
        }),
      index: {
        ai: withAiUsage(input.ai, input.recordUsage, "knowledge_selection"),
        question,
        candidates,
        fields: retrieval.indexFields,
        maxCandidates: retrieval.maxCandidates ?? 40,
        maxResults: retrieval.maxResults ?? 5,
      },
    });
    const selected = new Set(result.ids);
    const useful = fiches.filter((fiche) => selected.has(fiche.id));
    if (model.key === "connaissances") {
      for (const fiche of useful) {
        const titre = titleFor(fiche, model);
        const contenu = typeof fiche.data.contenu === "string" ? fiche.data.contenu : "";
        contexts.push(`## ${titre}\n${contenu}`);
        connaissances.push({ ref: fiche.legacyId ?? fiche.id, titre });
      }
    } else if (model.key === "photos" || model.key === "liens") {
      medias.push(...useful.map((fiche) => toMedia(fiche, model, input.organizationId)));
    } else {
      for (const fiche of useful) {
        contexts.push(
          `## ${model.label} — ${titleFor(fiche, model)}\n${JSON.stringify(fiche.data)}`,
        );
      }
    }
  }

  return { context: contexts.join("\n\n"), connaissances, medias, blocks: [] };
}

export function unifiedMediaUrl(media: Media, organizationId: string): string {
  return media.type === "photo" ? signedMediaUrl(media.id, organizationId) : (media.url ?? "");
}
