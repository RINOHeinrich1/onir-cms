import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { TemplateFicheBindingRepository } from "@/application/ports/template-fiche-data-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { resolveTemplateFicheBinding } from "@/application/use-cases/visual-templates/resolve-template-fiche-binding";
import { type ChatLink, channelsForLink } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { compileTemplateFicheConditions } from "@/domain/template-fiche-conditions";
import {
  compileFicheMapping,
  type FicheMappingItem,
  type FicheMappingNode,
  TEMPLATE_FICHE_LIMITS,
} from "@/domain/template-fiche-mapping";
import {
  type ConfigurationGraphReader,
  exportConfigurationGraph,
} from "./export-configuration-graph";
import type { exportLinkDependencies } from "./export-link-dependencies";
import { rejectKnownLocalResource } from "./export-presentation-assets";
import type { RecordAssetReader } from "./export-record-assets";
import {
  exportRecordData,
  type RecordExportOptions,
  type RecordExportReader,
} from "./export-record-data";
import type { PortableView, ViewReader } from "./portable-view";

type Surface = "page" | "widget";
type LinkProjection = Awaited<ReturnType<typeof exportLinkDependencies>>;
type Seed = { modelId: string; modelVersion: number };
type BindingKey = { surface: Surface; templateRef: string; contractKey: string };
type NativeBinding = BindingKey &
  (
    | PortableView
    | { mode: "disabled" | "unbound" }
    | {
        mode: "fiche_model";
        root: FicheCollecte;
        mapping: {
          collection: string;
          constants: Record<string, string | number | boolean>;
          item: FicheMappingItem;
        };
        conditions: ReturnType<typeof compileTemplateFicheConditions>;
        maxRows: number;
      }
  );
type PortableNode =
  | Exclude<FicheMappingNode, { kind: "object" | "array" }>
  | {
      kind: "object" | "array";
      field: string;
      modelRef: string;
      modelVersionRef: string;
      item: Record<string, PortableNode>;
    };
function unavailable(): never {
  throw new ValidationError("Binding de template absent, incompatible ou non portable");
}

/** Internal B02.B2 composition. Link, config, linkProjection and readers must
 * originate from the same authorized snapshot. Never accept them from a client.
 * No record reader, data projection or write is used. */
export async function exportTemplateBindings(
  readers: {
    templates: Pick<VisualTemplateRepository, "findVersionForOrganization">;
    fiches: TemplateFicheBindingRepository;
    businessViews?: ViewReader;
    models: ConfigurationGraphReader;
  },
  actor: Actor,
  link: ChatLink,
  config: ChatbotConfig,
  linkProjection: LinkProjection,
  dataExport?: {
    reader: RecordExportReader;
    options: RecordExportOptions;
    assets?: RecordAssetReader;
  },
  options: Readonly<{
    allowOwner?: boolean;
    extraModels?: readonly { modelId: string; modelVersion: number }[];
  }> = {},
) {
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "fiches_collecte:read");
  assertCan(actor, "project:read");
  const organizationId = organizationOf(actor);
  if (
    link.organizationId !== organizationId ||
    config.organizationId !== organizationId ||
    config.chatLinkId !== link.id
  )
    unavailable();
  const native: NativeBinding[] = [];
  const seeds = new Map<string, Seed>();
  const models = new Map<string, FicheCollecte>();
  async function model(id: string): Promise<FicheCollecte> {
    const cached = models.get(id);
    if (cached !== undefined) return cached;
    if (models.size >= 20) return unavailable();
    const found = await readers.models.findById(organizationId, id);
    if (found === null || found.id !== id || found.organizationId !== organizationId)
      return unavailable();
    models.set(id, found);
    return found;
  }
  function seed(id: string, version: number) {
    seeds.set(JSON.stringify([id, version]), { modelId: id, modelVersion: version });
  }
  for (const entry of options.extraModels ?? []) seed(entry.modelId, entry.modelVersion);
  const channels = channelsForLink(link);
  for (const surface of ["page", "widget"] as const) {
    const channel = channels[surface];
    const projected = linkProjection.chatbot.channels[surface];
    if (channel.visualTemplateId === null && channel.visualTemplateVersion === null) {
      if (projected.templateRef !== null) unavailable();
      continue;
    }
    assertCan(actor, "visualtemplates:read");
    if (
      channel.visualTemplateId === null ||
      channel.visualTemplateVersion === null ||
      projected.templateRef === null
    )
      return unavailable();
    const version = await readers.templates.findVersionForOrganization(
      organizationId,
      channel.visualTemplateId,
      channel.visualTemplateVersion,
    );
    const portable = linkProjection.templates.find((t) => t.ref === projected.templateRef);
    if (
      version === null ||
      portable === undefined ||
      version.templateId !== channel.visualTemplateId ||
      version.disabledAt !== null ||
      version.version !== channel.visualTemplateVersion ||
      version.manifest.version !== version.version ||
      portable.version !== version.version ||
      portable.key !== version.manifest.id ||
      portable.publisherId !== version.manifest.publisher.id
    )
      return unavailable();
    const contracts = version.manifest.dataContracts ?? [];
    if (contracts.length > 20 || new Set(contracts.map((c) => c.key)).size !== contracts.length)
      unavailable();
    for (const contract of contracts) {
      const key = { surface, templateRef: portable.ref, contractKey: contract.key };
      if (contract.provider === "business_view") {
        if (!readers.businessViews) return unavailable();
        const policy = await readers.businessViews.published({
          organizationId,
          surface,
          contractKey: contract.key,
          templateVersionId: version.id,
          linkId: link.id,
        });
        if (!policy) return unavailable();
        native.push({ ...key, ...policy, attachmentRef: "bv-" + (native.length + 1) });
        continue;
      }
      const resolved = await resolveTemplateFicheBinding(
        { fiches: readers.fiches },
        {
          organizationId,
          templateVersionId: version.id,
          contractKey: contract.key,
          linkId: link.id,
          surface,
        },
      );
      if (resolved.provider !== "fiche_model") {
        native.push({ ...key, mode: resolved.provider });
        continue;
      }
      const binding = resolved.binding;
      const root = await model(binding.modelId);
      // Same limits and current-version rule as the native projection. A stale
      // binding cannot be silently made functional by replacing its version.
      let count = 0;
      const ids = new Set<string>();
      function scan(value: unknown, depth: number) {
        if (++count > 3000 || depth > 16) unavailable();
        if (value === null || typeof value !== "object" || Array.isArray(value)) return;
        const obj = value as Record<string, unknown>;
        if ((obj.kind === "object" || obj.kind === "array") && typeof obj.modelId === "string")
          ids.add(obj.modelId);
        for (const child of Object.values(obj)) scan(child, depth + 1);
      }
      scan(binding.mapping, 0);
      if (
        new TextEncoder().encode(JSON.stringify(binding.mapping)).length >
        TEMPLATE_FICHE_LIMITS.mappingBytes
      )
        unavailable();
      for (const id of ids) await model(id);
      const compiled = compileFicheMapping({
        contract,
        root,
        modelVersion: binding.modelVersion,
        models: [...models.values()],
        mapping: binding.mapping,
        maxRows: binding.maxRows,
      });
      const conditions = compileTemplateFicheConditions(root, binding.conditions);
      // Constants and filters may contain user-entered data; never export known
      // internal resource URLs as ordinary scalar literals.
      rejectKnownLocalResource(binding.mapping);
      rejectKnownLocalResource(conditions);
      const item = Object.fromEntries(Object.entries(compiled.item).map(([k, n]) => [k, n.node]));
      function dependencies(nodes: FicheMappingItem) {
        for (const node of Object.values(nodes)) {
          if (node.kind === "object" || node.kind === "array") {
            seed(node.modelId, node.modelVersion);
            dependencies(node.item);
          }
        }
      }
      seed(root.id, binding.modelVersion);
      dependencies(item);
      native.push({
        ...key,
        mode: "fiche_model",
        root,
        mapping: { collection: compiled.collection, constants: compiled.constants, item },
        conditions,
        maxRows: binding.maxRows,
      });
    }
  }
  const buildGraph = (
    definitions: readonly import("@/domain/entities/chat-template").TemplateDefinition[] = [],
  ) =>
    exportConfigurationGraph(
      readers.models,
      actor,
      link.id,
      config,
      [...seeds.values()],
      definitions,
      { ...(options.allowOwner === true ? { allowOwner: true } : {}) },
    );
  const initialGraph = await buildGraph();
  const { graph, records, assets } =
    dataExport === undefined
      ? { graph: initialGraph, records: [], assets: [] }
      : await exportRecordData(
          {
            models: readers.models,
            records: dataExport.reader,
            ...(dataExport.assets === undefined ? {} : { assets: dataExport.assets }),
          },
          actor,
          link.id,
          config,
          initialGraph,
          dataExport.options,
          buildGraph,
        );
  function refs(id: string, number: number) {
    const found = models.get(id);
    if (found === undefined) return unavailable();
    const version = graph.modelVersions.find(
      (v) => v.modelRef === found.key && v.sourceVersion === number,
    );
    if (version === undefined) return unavailable();
    return { modelRef: found.key, modelVersionRef: version.ref };
  }
  function portableItem(item: FicheMappingItem): Record<string, PortableNode> {
    const out: Record<string, PortableNode> = Object.create(null);
    for (const [key, node] of Object.entries(item)) {
      switch (node.kind) {
        case "object":
        case "array":
          out[key] = {
            kind: node.kind,
            field: node.field,
            ...refs(node.modelId, node.modelVersion),
            item: portableItem(node.item),
          };
          break;
        case "field":
        case "meta":
        case "constant":
          out[key] = node;
          break;
      }
    }
    return out;
  }
  const bindings = native.map((b) => {
    const key = { surface: b.surface, templateRef: b.templateRef, contractKey: b.contractKey };
    if (b.mode === "business_view") return b;
    if (b.mode !== "fiche_model") return { ...key, mode: b.mode };
    return {
      ...key,
      mode: b.mode,
      ...refs(b.root.id, b.root.version),
      mapping: {
        collection: b.mapping.collection,
        constants: b.mapping.constants,
        item: portableItem(b.mapping.item),
      },
      conditions: b.conditions,
      maxRows: b.maxRows,
    };
  });
  // B03/B04 must materialize these effective states only at the new link scope.
  // An unbound source requires a disabled override if the target has a global binding.
  return { graph, bindings, records, assets };
}
