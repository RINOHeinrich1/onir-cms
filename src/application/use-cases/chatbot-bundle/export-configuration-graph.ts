import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type {
  FicheCollecteRepository,
  FicheCollecteVersion,
} from "@/application/ports/fiche-collecte-repository";
import { listSourceFieldPaths } from "@/domain/conversation-source-fields";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import type { ChatbotConfig, FicheDefinition } from "@/domain/entities/chatbot-config";
import {
  DEFAULT_CHATBOT_REPLY_MAX_TOKENS,
  defaultChatbotFallback,
} from "@/domain/entities/chatbot-config";
import { type FieldUsage, resolveFieldUsage } from "@/domain/entities/chatbot-information";
import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import { exportedModel } from "@/domain/fiche-model-bundle";

// Internal B02.A projection only. The final exporter must compose this with
// channel/template/binding/webhook projections in one consistent read snapshot,
// validate the whole document with B01, recheck authorization and audit delivery.
// Do not expose this helper or its partial output as a download endpoint.
export type ConfigurationGraphReader = Pick<
  FicheCollecteRepository,
  "findById" | "findByKey" | "findVersion"
>;

type PortableScope = { mode: "global" | "restricted"; links?: "self"[] };
type PortableDefaultScope = { mode: "global" | "restricted" | "none"; links?: "self"[] };
type PortableDefinition = Omit<ReturnType<typeof exportedModel>, "defaultScopeMode">;
type PortableModel = {
  ref: string;
  definition: PortableDefinition;
  scope: PortableScope;
  defaultScope: PortableDefaultScope;
  ownershipPolicy?: "shared" | "owner" | "legacy_unknown";
};
type PortableVersion = {
  ref: string;
  modelRef: string;
  sourceVersion: number;
  definition: FicheCollecteInput;
};
type PortableSnapshot = Omit<FicheDefinition, "sourceFicheId" | "sourceVersion" | "subFiches"> & {
  sourceModelRef?: string;
  sourceModelVersionRef?: string;
  subFiches?: PortableSnapshot[];
};
type PortableSource = {
  enabled: boolean;
  mode: "all" | "selected";
  recordRefs?: string[];
  fieldUsage: Record<string, FieldUsage>;
};
type PortableRecordSnapshot = Omit<
  TemplateDefinition,
  "sourceFicheId" | "sourceVersion" | "subFiches"
> & {
  sourceModelRef?: string;
  sourceModelVersionRef?: string;
  subFiches?: PortableRecordSnapshot[];
};
const MAX_MODELS = 20;
const MAX_RECORD_REFS = 2000;
const MAX_VERSIONS = 100;

// Whitelist fields rather than spreading persistence entities into the bundle.
function definition(input: FicheCollecteInput): FicheCollecteInput {
  return {
    key: input.key,
    label: input.label,
    description: input.description,
    intent: input.intent,
    fields: input.fields,
    statuses: input.statuses,
    renderTemplate: input.renderTemplate,
    instructions: input.instructions,
  };
}
function childKeys(fields: readonly TemplateField[]): string[] {
  return [
    ...new Set(
      fields
        .filter((field) => field.type === "fiche" || field.type === "tableau_de_fiches")
        .map((field) => field.ficheKey ?? ""),
    ),
  ].sort();
}
function unavailable(): never {
  // No identifier, name or foreign-tenant detail in a failure message.
  throw new ValidationError("Dépendance de configuration absente ou non portable");
}

/** Project a trusted, already-loaded configuration, never a client DTO.
 *  The supplied repository must belong to the same coherent read snapshot as
 *  config. B02.A intentionally has no record repository or secret access.
 */
export async function exportConfigurationGraph(
  reader: ConfigurationGraphReader,
  actor: Actor,
  chatLinkId: string,
  config: ChatbotConfig,
  additionalModels: readonly { modelId: string; modelVersion: number }[] = [],
  recordDefinitions: readonly TemplateDefinition[] = [],
  options: Readonly<{ allowOwner?: boolean }> = {},
) {
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "fiches_collecte:read");
  assertCan(actor, "project:read");
  const organizationId = organizationOf(actor);
  if (config.organizationId !== organizationId || config.chatLinkId !== chatLinkId) unavailable();
  const nativeSources = config.informationSources?.dataSources;
  if (config.mission === undefined || nativeSources === undefined)
    throw new ValidationError("Configuration historique non migrée : export impossible");

  const byKey = new Map<string, FicheCollecte>();
  const byId = new Map<string, FicheCollecte>();
  const versions = new Map<string, PortableVersion>();
  const models = new Map<string, PortableModel>();
  const warnings: { code: string; path: string; message: string }[] = [];
  const recordReferences: { ref: string; modelRef: string }[] = [];
  // Raw record identifiers only live in this function, never in its output.
  const selected = new Map<string, { ref: string; modelRef: string }>();

  function register(model: FicheCollecte | null): FicheCollecte {
    if (model === null || model.organizationId !== organizationId) return unavailable();
    const known = byKey.get(model.key);
    if (known !== undefined && known.id !== model.id) return unavailable();
    const knownId = byId.get(model.id);
    if (knownId !== undefined && knownId.key !== model.key) return unavailable();
    if (known !== undefined) return known;
    if (byKey.size >= MAX_MODELS) throw new ValidationError("Trop de modèles dans le bundle");
    byKey.set(model.key, model);
    byId.set(model.id, model);
    return model;
  }
  async function loadKey(key: string): Promise<FicheCollecte> {
    if (key === "") return unavailable();
    const cached = byKey.get(key);
    if (cached !== undefined) return cached;
    const model = await reader.findByKey(organizationId, key);
    if (model?.key !== key) return unavailable();
    return register(model);
  }
  async function loadId(id: string): Promise<FicheCollecte> {
    const cached = byId.get(id);
    if (cached !== undefined) return cached;
    const model = await reader.findById(organizationId, id);
    if (model?.id !== id) return unavailable();
    return register(model);
  }
  async function visit(model: FicheCollecte, ancestors: string[] = []): Promise<void> {
    if (model.ownershipPolicy === "owner" && options.allowOwner !== true)
      throw new ValidationError("Export d’un modèle individuel non pris en charge");
    if (ancestors.includes(model.key) || ancestors.length > 3)
      throw new ValidationError("Composition de modèles non portable");
    // Check every path in a shared DAG (not only the first encounter).
    for (const key of childKeys(model.fields))
      await visit(await loadKey(key), [...ancestors, model.key]);
    if (models.has(model.key)) return;
    const scope: PortableScope =
      model.scopeMode === "restricted"
        ? { mode: "restricted", links: model.chatLinkIds?.includes(chatLinkId) ? ["self"] : [] }
        : { mode: "global" };
    const defaultScope: PortableDefaultScope =
      model.defaultScopeMode === "restricted"
        ? {
            mode: "restricted",
            links: model.defaultChatLinkIds?.includes(chatLinkId) ? ["self"] : [],
          }
        : { mode: model.defaultScopeMode ?? "global" };
    if (model.scopeMode === "restricted" || model.defaultScopeMode === "restricted") {
      warnings.push({
        code: "scope_local_only",
        path: "/dependencies/models",
        message: "Une portée restreinte ne conserve que le chatbot exporté.",
      });
    }
    // ADR 0162's definition projection is reused; scope belongs outside it in V1.
    const { defaultScopeMode: _scope, ...portable } = exportedModel(model);
    models.set(model.key, {
      ref: model.key,
      definition: portable,
      scope,
      defaultScope,
      ...(options.allowOwner === true
        ? { ownershipPolicy: model.ownershipPolicy ?? "shared" }
        : {}),
    });
  }
  async function version(model: FicheCollecte, number: number): Promise<string> {
    if (!Number.isSafeInteger(number) || number < 1) return unavailable();
    const key = `${model.id}:${number}`;
    const existing = versions.get(key);
    if (existing !== undefined) return existing.ref;
    if (versions.size >= MAX_VERSIONS) throw new ValidationError("Trop de versions dans le bundle");
    const historical: FicheCollecteVersion | null = await reader.findVersion(
      organizationId,
      model.id,
      number,
    );
    if (
      historical === null ||
      historical.ficheCollecteId !== model.id ||
      historical.version !== number ||
      historical.key !== model.key
    )
      return unavailable();
    for (const child of childKeys(historical.fields)) await visit(await loadKey(child));
    const ref = `version-${versions.size + 1}`;
    versions.set(key, {
      ref,
      modelRef: model.key,
      sourceVersion: number,
      definition: definition(historical),
      ...(options.allowOwner === true ? { retrievalState: "declared" as const } : {}),
    });
    return ref;
  }
  async function snapshot(
    input: FicheDefinition,
    ancestors: string[] = [],
  ): Promise<PortableSnapshot> {
    if (ancestors.includes(input.key) || ancestors.length > 3)
      throw new ValidationError("Snapshot de collecte non portable");
    let sourceModelRef: string | undefined;
    let sourceModelVersionRef: string | undefined;
    if (input.sourceFicheId !== undefined) {
      const model = await loadId(input.sourceFicheId);
      await visit(model);
      sourceModelRef = model.key;
      if (input.sourceVersion !== undefined)
        sourceModelVersionRef = await version(model, input.sourceVersion);
    } else if (input.sourceVersion !== undefined) return unavailable();
    const subFiches: PortableSnapshot[] = [];
    for (const child of input.subFiches ?? [])
      subFiches.push(await snapshot(child, [...ancestors, input.key]));
    return {
      key: input.key,
      label: input.label,
      description: input.description,
      intent: input.intent,
      fields: input.fields,
      renderTemplate: input.renderTemplate,
      instructions: input.instructions,
      ...(input.statuses === undefined ? {} : { statuses: input.statuses }),
      ...(input.subFiches === undefined ? {} : { subFiches }),
      ...(sourceModelRef === undefined ? {} : { sourceModelRef }),
      ...(sourceModelVersionRef === undefined ? {} : { sourceModelVersionRef }),
    };
  }
  const fiches: PortableSnapshot[] = [];
  for (const fiche of config.fiches) fiches.push(await snapshot(fiche));
  const sources: Record<string, PortableSource> = Object.create(null);
  for (const key of Object.keys(nativeSources.models).sort()) {
    const source = nativeSources.models[key];
    if (source === undefined) return unavailable();
    const model = await loadKey(key);
    await visit(model);
    const paths = listSourceFieldPaths(model, [...byKey.values()]).map((field) => field.path);
    // Explicit empty policy must stay empty. For a legacy source, materialize
    // the actual native context/publicFields behavior on the current schema.
    const fieldUsage =
      source.fieldUsage === undefined
        ? Object.fromEntries(paths.map((path) => [path, resolveFieldUsage(source, path)]))
        : { ...source.fieldUsage };
    if (Object.keys(fieldUsage).some((path) => !paths.includes(path))) return unavailable();
    if (source.fieldUsage === undefined) {
      warnings.push({
        code: "legacy_field_usage_materialized",
        path: "/chatbot/config/informationSources/dataSources/models",
        message: "La politique historique est explicitée pour les champs actuels du modèle.",
      });
    }
    const recordRefs: string[] = [];
    if (source.mode === "selected") {
      for (const id of new Set(source.ficheIds)) {
        let entry = selected.get(id);
        if (entry !== undefined && entry.modelRef !== key) return unavailable();
        if (entry === undefined) {
          if (selected.size >= MAX_RECORD_REFS)
            throw new ValidationError("Trop de références de fiches dans le bundle");
          entry = { ref: `record-${selected.size + 1}`, modelRef: key };
          selected.set(id, entry);
          recordReferences.push(entry);
        }
        recordRefs.push(entry.ref);
      }
    }
    sources[key] = {
      enabled: source.enabled,
      mode: source.mode,
      fieldUsage,
      ...(source.mode === "selected" ? { recordRefs } : {}),
    };
  }
  // Bindings may be the only consumers of a model/version. Seed the same
  // graph, preserving its deduplication, scope, limits and historical reads.
  if (additionalModels.length > MAX_VERSIONS) unavailable();
  for (const entry of additionalModels) {
    const model = await loadId(entry.modelId);
    await visit(model);
    await version(model, entry.modelVersion);
  }
  // B02.C1: preserve native record snapshots, including their own historical
  // child definitions. Append dependencies after bindings so their refs remain stable.
  async function recordSnapshot(
    input: TemplateDefinition,
    ancestors: string[] = [],
  ): Promise<PortableRecordSnapshot> {
    if (ancestors.includes(input.key) || ancestors.length > 3) return unavailable();
    let origin: { sourceModelRef?: string; sourceModelVersionRef?: string } = {};
    if (input.sourceFicheId !== undefined) {
      const model = await loadId(input.sourceFicheId);
      if (model.key !== input.key) return unavailable();
      await visit(model);
      origin = { sourceModelRef: model.key };
      if (input.sourceVersion !== undefined)
        origin.sourceModelVersionRef = await version(model, input.sourceVersion);
    } else if (input.sourceVersion !== undefined) return unavailable();
    const subFiches: PortableRecordSnapshot[] = [];
    for (const child of input.subFiches ?? [])
      subFiches.push(await recordSnapshot(child, [...ancestors, input.key]));
    return {
      key: input.key,
      label: input.label,
      description: input.description,
      systemPrompt: input.systemPrompt,
      fields: input.fields,
      renderTemplate: input.renderTemplate,
      ...(input.simple === undefined ? {} : { simple: input.simple }),
      ...(input.statuses === undefined ? {} : { statuses: input.statuses }),
      ...(input.subFiches === undefined ? {} : { subFiches }),
      ...origin,
    };
  }
  if (recordDefinitions.length > 500) return unavailable();
  const recordSnapshots: PortableRecordSnapshot[] = [];
  for (const input of recordDefinitions) recordSnapshots.push(await recordSnapshot(input));
  if (recordReferences.length > 0)
    warnings.push({
      code: "records_not_included",
      path: "/dependencies/recordReferences",
      message:
        "Sélections de fiches à résoudre dans l’organisation cible ; aucune donnée métier incluse.",
    });
  return {
    config: {
      mission: config.mission,
      behaviorMode: config.behaviorMode,
      collectionMode: config.collectionMode,
      systemPrompt: config.systemPrompt,
      simple: config.simple,
      replyMaxTokens: config.replyMaxTokens ?? DEFAULT_CHATBOT_REPLY_MAX_TOKENS,
      fallback: config.fallback ?? defaultChatbotFallback(),
      fiches,
      informationSources: { dataSources: { models: sources } },
    },
    models: [...models.values()],
    modelVersions: [...versions.values()],
    recordReferences,
    recordSnapshots,
    warnings,
  };
}
