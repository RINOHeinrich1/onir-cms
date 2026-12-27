import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ConflictError, ValidationError } from "@/application/errors";
import type { BundleProvisioningWriter } from "@/application/ports/chatbot-bundle-provisioning-writer";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { resolveModelDefinition } from "@/application/use-cases/fiche/manage-fiches";
import { validateDataResources } from "@/application/use-cases/fiches/resources/validate-data-resources";
import {
  assertAssignableProvider,
  type LinkAiAssignmentDependencies,
} from "@/application/use-cases/links/link-ai-assignment";
import { resolveLinkChannels } from "@/application/use-cases/links/link-channels";
import { parseLabel, parseLinkQuotas } from "@/application/use-cases/links/link-fields";
import { registeredBundleV1Issues } from "@/domain/chatbot-bundle/registered-v1";
import { listSourceFieldPaths } from "@/domain/conversation-source-fields";
import { legacyChannelFields, parseLinkSources } from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import {
  type FicheDefinition,
  parseChatbotConfigForPersistence,
} from "@/domain/entities/chatbot-config";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { findFicheStatus } from "@/domain/entities/fiche-status";
import { ficheResourceForField } from "@/domain/fiche-resource";
import {
  assertSearchToolConfigAllowedForLink,
  defaultSearchToolConfig,
} from "@/domain/fiche-search-tool-config";
import type { FicheMappingItem, FicheMappingNode } from "@/domain/template-fiche-mapping";
import { validateTemplateData } from "@/domain/validate-template-data";
import type { RecordImportReader } from "./inspect-records";
import type {
  materializeStructuralDependencies,
  StructuralImportMapping,
} from "./materialize-structural-dependencies";

import { RegisteredBundleV1Error } from "./registered-v1-error";

type Prepared = Awaited<ReturnType<typeof materializeStructuralDependencies>>;
export type PhysicalAsset = {
  key: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
};
type Obj = Record<string, unknown>;
type PortableSnapshot<T> = Omit<T, "sourceFicheId" | "sourceVersion" | "subFiches"> & {
  sourceModelRef?: string;
  sourceModelVersionRef?: string;
  subFiches?: PortableSnapshot<T>[];
};
type PortableChannel = {
  enabled: boolean;
  identificationMode: string;
  templateRef: string | null;
  privacyRef: string | null;
  theme: Record<string, string>;
  params: Obj;
  widgetConfig: Obj;
};
type PortableRecord = {
  ref: string;
  modelRef: string;
  modelVersionRef?: string;
  definitionSnapshot?: PortableSnapshot<TemplateDefinition>;
  data: Obj;
  qualificationStatusKey?: string | null;
};
type Document = {
  chatbot: {
    type: "standard" | "specifique";
    label: string;
    expiresAt: string | null;
    userStateEnabled: boolean;
    quotas: Obj;
    channels: Record<"page" | "widget", PortableChannel>;
    config: Obj & {
      fiches: PortableSnapshot<FicheDefinition>[];
      informationSources: {
        dataSources: {
          models: Record<
            string,
            {
              enabled: boolean;
              mode: "all" | "selected";
              fieldUsage: Obj;
            }
          >;
        };
      };
    };
  };
  records?: PortableRecord[];
};

type Readers = LinkAiAssignmentDependencies & {
  models: Pick<FicheCollecteRepository, "findById" | "findByKey" | "findVersion">;
  templates: Pick<VisualTemplateRepository, "findVersion" | "findAssignedById">;
  /** Must lock the exact eligible row for the duration of the write transaction. */
  recordTargets: RecordImportReader;
};
function unresolved(): never {
  throw new ConflictError("Dépendance de provisioning non résolue");
}
function required<T>(value: T | undefined | null): T {
  if (value == null) return unresolved();
  return value;
}
function origin(mapping: StructuralImportMapping, ref?: string, versionRef?: string) {
  if (ref === undefined) {
    if (versionRef !== undefined) return unresolved();
    return {};
  }
  const model = required(mapping.models.get(ref));
  const version = versionRef === undefined ? undefined : required(mapping.versions.get(versionRef));
  if (version !== undefined && version.modelId !== model.id) return unresolved();
  return {
    sourceFicheId: model.id,
    ...(version === undefined ? {} : { sourceVersion: version.version }),
  };
}
function collectionSnapshot(
  snapshot: PortableSnapshot<FicheDefinition>,
  mapping: StructuralImportMapping,
): FicheDefinition {
  const { sourceModelRef, sourceModelVersionRef, subFiches, ...rest } = snapshot;
  return {
    ...rest,
    ...origin(mapping, sourceModelRef, sourceModelVersionRef),
    ...(subFiches === undefined
      ? {}
      : { subFiches: subFiches.map((child) => collectionSnapshot(child, mapping)) }),
  };
}
function recordSnapshot(
  snapshot: PortableSnapshot<TemplateDefinition>,
  mapping: StructuralImportMapping,
): TemplateDefinition {
  const { sourceModelRef, sourceModelVersionRef, subFiches, ...rest } = snapshot;
  return {
    ...rest,
    ...origin(mapping, sourceModelRef, sourceModelVersionRef),
    ...(subFiches === undefined
      ? {}
      : { subFiches: subFiches.map((child) => recordSnapshot(child, mapping)) }),
  };
}

/** B04.B: only from B04.A's fresh internal plan and local mapping, never a client
 * preview. Writers and readers share that same transaction. No commit path here. */
export async function materializeChatbot(
  readers: Readers,
  writer: BundleProvisioningWriter,
  actor: Actor,
  prepared: Prepared,
  physicalAssets: ReadonlyMap<string, PhysicalAsset> = new Map(),
  templateParamAssets: ReadonlyMap<
    string,
    { key: string; mime: string; sizeBytes: number }
  > = new Map(),
) {
  const org = organizationOf(actor);
  assertCan(actor, "links:import");
  assertCan(actor, "links:create");
  assertCan(actor, "project:write");
  const { mapping, composed } = prepared;
  const assets = composed.inspected.assets;
  const records = assets.records;
  const bindings = records.bindings;
  const functional = bindings.functional;
  if (functional.structural.organizationId !== org || functional.structural.actorId !== actor.id)
    return unresolved();
  // This map handles fiche resources only. Planned template packages are
  // materialized separately by the structural writer. Presentation assets
  // remain unsupported.
  if (
    assets.verifiedAssets.some(
      (asset) => asset.kind !== "fiche_resource" && asset.kind !== "template_param",
    )
  )
    throw new ValidationError("Ressources physiques non matérialisées");
  const doc = composed.document as Document; // exact B01-validated, renamed document
  const chatbot = doc.chatbot;
  if (registeredBundleV1Issues(chatbot.channels).length > 0) throw new RegisteredBundleV1Error();
  if (chatbot.type !== "standard") return unresolved();
  const actualModels = new Map<string, FicheCollecte>();
  for (const [ref, target] of mapping.models) {
    const model = required(await readers.models.findById(org, target.id));
    if (
      model.organizationId !== org ||
      model.key !== target.key ||
      model.version !== target.version
    )
      return unresolved();
    actualModels.set(ref, model);
  }
  const modelFor = (ref: string) => required(actualModels.get(ref));
  const currentVersion = (ref: string, versionRef: string) => {
    const model = modelFor(ref);
    const version = required(mapping.versions.get(versionRef));
    if (version.modelId !== model.id || version.version !== model.version) return unresolved();
    return model;
  };
  const paramUrls = new Map<string, string>();
  for (const [ref, asset] of templateParamAssets) {
    paramUrls.set(
      ref,
      await writer.createTemplateParamAsset({
        storageKey: asset.key,
        mime: asset.mime,
        sizeBytes: asset.sizeBytes,
      }),
    );
  }
  function replaceParamAssetUrls(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(replaceParamAssetUrls);
    if (value !== null && typeof value === "object") {
      const object = value as Record<string, unknown>;
      if (typeof object.$asset === "string") {
        const url = paramUrls.get(object.$asset);
        if (url === undefined) return unresolved();
        return url;
      }
      return Object.fromEntries(
        Object.entries(object).map(([key, child]) => [key, replaceParamAssetUrls(child)]),
      );
    }
    return value;
  }
  const channelsInput = Object.fromEntries(
    Object.entries(chatbot.channels).map(([surface, channel]) => {
      const template =
        channel.templateRef === null ? null : required(mapping.templates.get(channel.templateRef));
      return [
        surface,
        {
          enabled: channel.enabled,
          identificationMode: channel.identificationMode,
          confidentialiteId:
            channel.privacyRef === null ? null : required(mapping.privacy.get(channel.privacyRef)),
          visualTemplateId: template?.templateId ?? null,
          visualTemplateVersion: template?.version ?? null,
          visualTemplateConfig: channel.theme,
          visualTemplateParams: replaceParamAssetUrls(channel.params) as Record<string, unknown>,
          widgetConfig: channel.widgetConfig,
        },
      ];
    }),
  );
  const channels = await resolveLinkChannels({
    type: chatbot.type,
    source: { channels: channelsInput },
    organizationId: org,
    defaultConfidentialiteId: null,
    visualTemplates: readers.templates,
  });
  for (const surface of ["page", "widget"] as const)
    if (
      channels[surface].identificationMode !== chatbot.channels[surface].identificationMode ||
      channels[surface].enabled !== chatbot.channels[surface].enabled
    )
      return unresolved();
  const ai = required(functional.aiTarget);
  if (ai.aiProviderId !== null) assertCan(actor, "ai:assign");
  await assertAssignableProvider(readers, org, ai);
  const quotas = parseLinkQuotas(chatbot.quotas);
  // Expired dates deliberately remain expired. The native creation parser rejects
  // past dates, whereas the portable contract requires preserving them.
  const expiresAt = chatbot.expiresAt;
  if (expiresAt !== null && !Number.isFinite(Date.parse(expiresAt))) return unresolved();
  await writer.createLink({
    label: parseLabel(chatbot.label),
    type: chatbot.type,
    appUserId: null,
    createdBy: actor.id,
    expiresAt,
    sources: parseLinkSources(undefined),
    userStateEnabled: chatbot.userStateEnabled,
    ...legacyChannelFields(channels),
    channels,
    ...ai,
    ...quotas,
  });
  const registeredAssets = new Set<string>();
  for (const asset of physicalAssets.values()) {
    if (registeredAssets.has(asset.key)) continue;
    await writer.createFicheResource({
      storageKey: asset.key,
      mime: asset.mime,
      sizeBytes: asset.sizeBytes,
      sha256: asset.sha256,
    });
    registeredAssets.add(asset.key);
  }
  const assetMapping = new Map(physicalAssets);
  function replaceAssetMarkers(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(replaceAssetMarkers);
    if (value !== null && typeof value === "object") {
      const object = value as Record<string, unknown>;
      if (typeof object.$asset === "string") {
        const asset = assetMapping.get(object.$asset);
        if (asset === undefined) return unresolved();
        return asset.key;
      }
      return Object.fromEntries(
        Object.entries(object).map(([key, child]) => [key, replaceAssetMarkers(child)]),
      );
    }
    return value;
  }
  const recordIds = new Map<string, { id: string; modelRef: string }>();
  if (records.records.length || records.recordTargets.length) assertCan(actor, "links:import_data");
  for (const target of records.recordTargets) {
    const model = modelFor(target.modelRef);
    const actual = await readers.recordTargets.findReusable(org, model.id, target.id);
    if (
      !actual ||
      actual.id !== target.id ||
      actual.organizationId !== org ||
      actual.modelId !== model.id
    )
      return unresolved();
    recordIds.set(target.ref, { id: target.id, modelRef: target.modelRef });
  }
  for (const instruction of records.records) {
    const record = required(doc.records?.find((r) => r.ref === instruction.ref));
    if (record.modelRef !== instruction.modelRef || recordIds.has(record.ref)) return unresolved();
    const model = modelFor(record.modelRef);
    const version =
      record.modelVersionRef === undefined
        ? undefined
        : required(mapping.versions.get(record.modelVersionRef));
    if (version !== undefined && version.modelId !== model.id) return unresolved();
    let definition: TemplateDefinition;
    if (record.definitionSnapshot !== undefined) {
      definition = recordSnapshot(record.definitionSnapshot, mapping);
      if (version !== undefined) {
        if (definition.sourceVersion !== undefined && definition.sourceVersion !== version.version)
          return unresolved();
        definition = { ...definition, sourceFicheId: model.id, sourceVersion: version.version };
      }
    } else if (version !== undefined && version.version !== model.version) {
      const historical = required(await readers.models.findVersion(org, model.id, version.version));
      if (historical.fields.some((f) => f.type === "fiche" || f.type === "tableau_de_fiches"))
        return unresolved();
      definition = await resolveModelDefinition(readers.models, org, {
        ...model,
        ...historical,
        id: model.id,
      });
    } else {
      definition = await resolveModelDefinition(readers.models, org, model);
    }
    if (
      definition.key !== model.key ||
      (definition.sourceFicheId !== undefined && definition.sourceFicheId !== model.id)
    )
      return unresolved();
    const mappedData = replaceAssetMarkers(record.data) as Record<string, unknown>;
    const checked = validateTemplateData(definition, mappedData, {}, true, {
      allowFicheResource: (value) => ficheResourceForField(value, org, "image") !== null,
    });
    if (!checked.ok) throw new ValidationError("Données de fiche invalides");
    await validateDataResources(definition, checked.value, org, async (key) => {
      const asset = [...assetMapping.values()].find((entry) => entry.key === key);
      return asset === undefined ? null : { mime: asset.mime, sizeBytes: asset.sizeBytes };
    });
    const statusKey = record.qualificationStatusKey ?? null;
    if (statusKey !== null) {
      const status = findFicheStatus(definition.statuses, statusKey);
      if (status === null || status.archivedAt != null) return unresolved();
    }
    const id = await writer.createRecord({
      conversationId: null,
      appUserId: null,
      createdBy: actor.id,
      ficheCollecteId: model.id,
      ficheKey: model.key,
      definition,
      data: checked.value,
      scopeMode: instruction.scope.mode,
      chatLinkIds: instruction.scope.mode === "restricted" ? [mapping.futureLinkId] : [],
      archivee: instruction.archivee,
      qualificationStatusKey: statusKey,
    });
    recordIds.set(record.ref, { id, modelRef: record.modelRef });
  }
  const sources: Record<string, unknown> = Object.create(null);
  for (const selection of records.selections) {
    const model = modelFor(selection.modelRef);
    const source = required(
      chatbot.config.informationSources.dataSources.models[selection.modelRef],
    );
    if (source.mode !== selection.mode) return unresolved();
    const paths = new Set(
      listSourceFieldPaths(model, [...actualModels.values()]).map((f) => f.path),
    );
    if (Object.keys(source.fieldUsage).some((path) => !paths.has(path))) return unresolved();
    const ficheIds = selection.recordRefs.map((ref) => {
      const record = required(recordIds.get(ref));
      if (record.modelRef !== selection.modelRef) return unresolved();
      return record.id;
    });
    sources[model.key] = {
      enabled: source.enabled,
      mode: selection.mode,
      ficheIds,
      fieldUsage: source.fieldUsage,
    };
  }
  const config = parseChatbotConfigForPersistence({
    ...chatbot.config,
    fiches: chatbot.config.fiches.map((snapshot) => collectionSnapshot(snapshot, mapping)),
    informationSources: { dataSources: { models: sources } },
  });
  if (!config.ok) throw new ValidationError("Configuration de chatbot invalide");
  assertSearchToolConfigAllowedForLink(
    channels,
    config.value.informationSources?.fiches ?? config.value.searchTool ?? defaultSearchToolConfig(),
  );
  await writer.createConfig(config.value);
  for (const binding of bindings.overrides) {
    const template = required(mapping.templates.get(binding.templateRef));
    const channel = chatbot.channels[binding.surface];
    if (channel.templateRef !== binding.templateRef) return unresolved();
    const common = {
      version: template.version,
      contractKey: binding.contractKey,
      linkId: mapping.futureLinkId,
      surface: binding.surface,
      expectedRevision: 0,
    };
    if (binding.mode === "business_view") {
      await writer.publishBinding(template.templateId, { ...binding, ...common });
      continue;
    }
    if (binding.mode === "disabled") {
      await writer.publishBinding(template.templateId, { ...common, mode: "disabled" });
      continue;
    }
    // Rebuild nested model IDs/versions from materialized rows, never B03's virtual IDs.
    type Item = typeof binding.mapping.item;
    function remapItem(item: Item): FicheMappingItem {
      const result: FicheMappingItem = Object.create(null);
      for (const [key, node] of Object.entries(item)) {
        if ("modelRef" in node) {
          const model = currentVersion(node.modelRef, node.modelVersionRef);
          result[key] = {
            kind: node.kind,
            field: node.field,
            modelId: model.id,
            modelVersion: model.version,
            item: remapItem(node.item),
          };
        } else result[key] = node as FicheMappingNode;
      }
      return result;
    }
    const root = currentVersion(binding.modelRef, binding.modelVersionRef);
    await writer.publishBinding(template.templateId, {
      ...common,
      mode: "fiche_model",
      modelId: root.id,
      mapping: { ...binding.mapping, item: remapItem(binding.mapping.item) },
      conditions: binding.conditions,
      maxRows: binding.maxRows ?? 100,
    });
  }
  return { linkId: mapping.futureLinkId, recordIds };
}
