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
import { safeSourceErrorCode, traceDataSource } from "./data-source-diagnostics";

type RuntimeFicheRepository = Required<Pick<FicheRepository, "listForModelRuntime">>;
export type UnifiedDataSourceDependencies = {
  fiches: RuntimeFicheRepository;
  ficheCollectes: Pick<FicheCollecteRepository, "list">;
};

type OptionalDependencies = { fiches?: FicheRepository; ficheCollectes?: FicheCollecteRepository };

export type UnifiedDataSourcesResult = {
  context: string;
  connaissances: ConnaissanceRef[];
  medias: Media[];
  blocks: MessageBlock[];
  degraded: boolean;
};

export function hasUnifiedDataConfiguration(config: ChatbotConfig | null): boolean {
  return config?.informationSources?.dataSources !== undefined;
}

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

type UnifiedInput = {
  deps: UnifiedDataSourceDependencies;
  organizationId: string;
  link: ChatLink;
  config: ChatbotConfig;
  question: string;
  ai: AiClient;
  recordUsage: RecordAiUsage;
  conversationId?: string;
};

function traceBase(input: Omit<UnifiedInput, "deps">) {
  return {
    organizationId: input.organizationId,
    linkId: input.link.id,
    configId: input.config.id,
    ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
  };
}

function emptyResult(degraded: boolean): UnifiedDataSourcesResult {
  return { context: "", connaissances: [], medias: [], blocks: [], degraded };
}

/** Adaptateur de transition : le moteur ne reçoit jamais de port incomplet. */
export async function resolveUnifiedDataSources(
  input: Omit<UnifiedInput, "deps"> & { deps: OptionalDependencies },
): Promise<UnifiedDataSourcesResult> {
  if (!hasUnifiedDataSources(input.config)) {
    traceDataSource({
      ...traceBase(input),
      stage: "routing",
      status: "skipped",
      code: "no_enabled_models",
    });
    return emptyResult(false);
  }
  const { fiches, ficheCollectes } = input.deps;
  if (fiches?.listForModelRuntime === undefined || ficheCollectes === undefined) {
    traceDataSource({
      ...traceBase(input),
      stage: "dependencies",
      status: "failed",
      code:
        fiches === undefined
          ? "missing_fiches"
          : ficheCollectes === undefined
            ? "missing_models"
            : "missing_runtime_method",
    });
    return emptyResult(true);
  }
  traceDataSource({ ...traceBase(input), stage: "dependencies", status: "ok" });
  return executeUnifiedDataSources({
    ...input,
    deps: {
      fiches: { listForModelRuntime: fiches.listForModelRuntime.bind(fiches) },
      ficheCollectes,
    },
  });
}

/** Exécute les sources unifiées avec des ports obligatoires. */
export async function executeUnifiedDataSources(
  input: UnifiedInput,
): Promise<UnifiedDataSourcesResult> {
  const dataSources: ChatbotDataSources | undefined = input.config.informationSources?.dataSources;
  if (dataSources === undefined) return emptyResult(false);
  const trace = traceBase(input);
  const enabled = Object.entries(dataSources.models).filter(([, entry]) => entry.enabled);
  if (enabled.length === 0) return emptyResult(false);
  traceDataSource({ ...trace, stage: "routing", status: "ok", count: enabled.length });
  let models: FicheCollecte[];
  try {
    models = await input.deps.ficheCollectes.list(input.organizationId);
  } catch (error) {
    traceDataSource({
      ...trace,
      stage: "models",
      status: "failed",
      code: safeSourceErrorCode(error),
    });
    return emptyResult(true);
  }
  const selectedModels = models.filter((model) => dataSources.models[model.key]?.enabled === true);
  traceDataSource({
    ...trace,
    stage: "models",
    status: selectedModels.length === 0 ? "empty" : "ok",
    count: selectedModels.length,
  });
  let degraded = false;
  for (const [key] of enabled) {
    if (!selectedModels.some((model) => model.key === key)) {
      degraded = true;
      traceDataSource({
        ...trace,
        modelKey: key,
        stage: "models",
        status: "failed",
        code: "model_not_found",
      });
    }
  }
  const contexts: string[] = [];
  const connaissances: ConnaissanceRef[] = [];
  const medias: Media[] = [];

  for (const model of selectedModels) {
    const source = dataSources.models[model.key];
    if (source === undefined) continue;
    const ficheIds = source.mode === "selected" ? source.ficheIds : null;
    const modelTrace = { ...trace, modelKey: model.key };
    if (source.mode === "selected" && ficheIds !== null && ficheIds.length === 0) {
      traceDataSource({
        ...modelTrace,
        stage: "selection",
        status: "empty",
        code: "no_selected_ids",
      });
      continue;
    }
    let fiches: Fiche[];
    try {
      fiches = await input.deps.fiches.listForModelRuntime(
        input.organizationId,
        input.link.id,
        model.key,
        ficheIds,
      );
    } catch (error) {
      degraded = true;
      traceDataSource({
        ...modelTrace,
        stage: "repository",
        status: "failed",
        code: safeSourceErrorCode(error),
      });
      continue;
    }
    traceDataSource({
      ...modelTrace,
      stage: "repository",
      status: fiches.length === 0 ? "empty" : "ok",
      count: fiches.length,
    });
    if (fiches.length === 0) continue;
    const retrieval = parseRetrieval(model.retrieval) ?? {
      mode: "index" as const,
      indexFields:
        model.fields.length === 0
          ? [{ name: "titre", label: "Titre" }]
          : model.fields.map((field) => ({ name: field.name, label: field.label })),
      maxCandidates: 40,
      maxResults: 5,
    };
    const question = input.question.trim();
    const candidates = fiches.map((fiche) => ({
      id: fiche.id,
      values: valuesFor(fiche, model),
    }));
    let retrievalFailed = false;
    const result = await retrieveFicheIds({
      mode: retrieval.mode,
      onFailure: (code) => {
        retrievalFailed = true;
        traceDataSource({
          ...modelTrace,
          stage: "retrieval",
          status: "failed",
          code,
          strategy: retrieval.mode,
        });
      },
      search: async () =>
        searchFicheIdsByIndex({
          question,
          candidates,
          fields: retrieval.indexFields,
          maxCandidates: retrieval.maxCandidates ?? 40,
          maxResults: retrieval.maxResults ?? 5,
        }),
      index: {
        ai: withAiUsage(
          input.ai,
          input.recordUsage,
          model.key === "photos" || model.key === "liens"
            ? "media_selection"
            : "knowledge_selection",
        ),
        question,
        candidates,
        fields: retrieval.indexFields,
        maxCandidates: retrieval.maxCandidates ?? 40,
        maxResults: retrieval.maxResults ?? 5,
      },
    });
    if (retrievalFailed && result.ids.length === 0) degraded = true;
    traceDataSource({
      ...modelTrace,
      stage: "retrieval",
      status: result.ids.length > 0 ? "ok" : retrievalFailed ? "failed" : "empty",
      count: result.ids.length,
      strategy: result.strategy,
    });
    const selected = new Set(result.ids);
    const useful = fiches.filter((fiche) => selected.has(fiche.id));
    if (model.key === "connaissances") {
      for (const fiche of useful) {
        const titre = titleFor(fiche, model);
        const contenu = typeof fiche.data.contenu === "string" ? fiche.data.contenu : "";
        const otherFields = Object.fromEntries(
          model.fields
            .filter(
              (field) =>
                field.name !== "titre" &&
                field.name !== "contenu" &&
                fiche.data[field.name] !== undefined,
            )
            .map((field) => [field.name, fiche.data[field.name]]),
        );
        contexts.push(
          `## ${titre}\n${contenu}${Object.keys(otherFields).length === 0 ? "" : `\n${JSON.stringify(otherFields)}`}`,
        );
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

  traceDataSource({
    ...trace,
    stage: "context",
    status: degraded ? "failed" : contexts.length + medias.length > 0 ? "ok" : "empty",
    count: contexts.length + medias.length,
  });
  return { context: contexts.join("\n\n"), connaissances, medias, blocks: [], degraded };
}

export function unifiedMediaUrl(media: Media, organizationId: string): string {
  return media.type === "photo" ? signedMediaUrl(media.id, organizationId) : (media.url ?? "");
}
