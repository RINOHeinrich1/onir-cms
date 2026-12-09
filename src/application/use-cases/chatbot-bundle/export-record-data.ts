import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { dataFileConstraints } from "@/domain/data-file-constraints";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { Fiche } from "@/domain/entities/fiche";
import { findFicheStatus } from "@/domain/entities/fiche-status";
import { validateTemplateData } from "@/domain/validate-template-data";
import type {
  ConfigurationGraphReader,
  exportConfigurationGraph,
} from "./export-configuration-graph";
import { rejectKnownLocalResource } from "./export-presentation-assets";
import { type RecordAssetReader, recordAssetProjection } from "./export-record-assets";
import { BUNDLE_LIMITS } from "./validate-bundle";

type Graph = Awaited<ReturnType<typeof exportConfigurationGraph>>;
export type RecordExportReader = {
  // Exact canonical ID, tenant, model and runtime scope; never list all records.
  findEligible(
    organizationId: string,
    linkId: string,
    modelId: string,
    id: string,
  ): Promise<Fiche | null>;
};
export type RecordExportOptions = {
  includeRecords: boolean;
  includeRecordAssets?: boolean;
  selections: readonly { modelRef: string; recordId: string }[];
};
function unavailable(): never {
  throw new ValidationError("Fiche absente, non autorisée ou non portable");
}
function obj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
// Reject local keys and resource URLs even if accidentally stored in a text field.
// Deployment-specific aliases, free-text sensitivity and final review remain B02.D.
function checkValue(value: unknown): void {
  if (typeof value !== "string") return;
  rejectKnownLocalResource(value);
  if (
    /orgs\/[0-9a-f-]+\/|onir-resource(?:-v2)?:|[?&](?:x-amz-credential|x-amz-security-token|x-goog-credential)=/i.test(
      value,
    )
  )
    unavailable();
}
async function projectData(
  definition: TemplateDefinition,
  data: Record<string, unknown>,
  assets: ReturnType<typeof recordAssetProjection>,
  depth = 0,
): Promise<{ portable: Record<string, unknown>; validation: Record<string, unknown> }> {
  if (depth > 3) unavailable();
  const portable: Record<string, unknown> = {};
  const validation: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) unavailable();
    const field = definition.fields.find((f) => f.name === key);
    if (field === undefined) unavailable();
    if (value === null) {
      portable[key] = validation[key] = value;
      continue;
    }
    if (field.type === "fiche" || field.type === "tableau_de_fiches") {
      const child = definition.subFiches?.find((s) => s.key === field.ficheKey);
      if (child === undefined) unavailable();
      if (field.type === "fiche" && obj(value)) {
        const row = await projectData(child, value, assets, depth + 1);
        portable[key] = row.portable;
        validation[key] = row.validation;
      } else if (field.type === "tableau_de_fiches" && Array.isArray(value)) {
        const rows = [];
        for (const row of value) {
          if (!obj(row)) unavailable();
          rows.push(await projectData(child, row, assets, depth + 1));
        }
        portable[key] = rows.map((row) => row.portable);
        validation[key] = rows.map((row) => row.validation);
      } else unavailable();
    } else if (field.type === "file" || field.type === "image") {
      if (Array.isArray(value)) {
        if (
          field.type !== "file" ||
          value.length > dataFileConstraints(field, definition.key === "photos").maxFiles
        )
          unavailable();
        const entries = [];
        for (const entry of value) {
          if (typeof entry !== "string" || entry.trim() === "") unavailable();
          entries.push(await assets.value(entry, field, definition));
        }
        portable[key] = entries.map((entry) => entry.portable);
        validation[key] = entries.map((entry) => entry.validation);
      } else {
        const entry = await assets.value(value, field, definition);
        portable[key] = entry.portable;
        validation[key] = entry.validation;
      }
    } else {
      const values = Array.isArray(value) ? value : [value];
      for (const entry of values) {
        if (entry !== null && !["string", "number", "boolean"].includes(typeof entry))
          unavailable();
        checkValue(entry);
      }
      portable[key] = validation[key] = value;
    }
  }
  if (!validateTemplateData(definition, validation, {}, true).ok) unavailable();
  return { portable, validation };
}

/** Internal read-only component. Initial graph and rebuild must come from the
 * same authorized read snapshot. No implicit export for mode all; no customer collection histories.
 * Assets require separate opt-in. B02.D validates the final whole bundle. */
export async function exportRecordData(
  readers: {
    models: ConfigurationGraphReader;
    records: RecordExportReader;
    assets?: RecordAssetReader;
  },
  actor: Actor,
  linkId: string,
  config: ChatbotConfig,
  graph: Graph,
  options: RecordExportOptions,
  rebuild: (definitions: readonly TemplateDefinition[]) => Promise<Graph>,
) {
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "fiches_collecte:read");
  assertCan(actor, "project:read");
  const org = organizationOf(actor);
  if (config.organizationId !== org || config.chatLinkId !== linkId) unavailable();
  if (!options.includeRecords) {
    if (options.selections.length > 0 || options.includeRecordAssets) unavailable();
    return { graph, records: [], assets: [] };
  }
  assertCan(actor, "links:export_data");
  if (options.includeRecordAssets && readers.assets === undefined) unavailable();
  const assetProjection = recordAssetProjection(
    org,
    options.includeRecordAssets ? readers.assets : undefined,
  );
  if (options.selections.length > 500) unavailable();
  if (options.selections.length === 0) return { graph, records: [], assets: [] };

  // Recover the deterministic opaque refs of B02.A from its native selected
  // source ordering. Raw identifiers stay local and never enter the output.
  const byId = new Map<string, { ref: string; modelRef: string }>();
  const native = config.informationSources?.dataSources?.models;
  if (native === undefined) unavailable();
  for (const [modelRef, source] of Object.entries(native)) {
    if (source.mode !== "selected") continue;
    const ids = [...new Set(source.ficheIds)];
    const refs = graph.config.informationSources.dataSources.models[modelRef]?.recordRefs;
    if (refs === undefined || refs.length !== ids.length) unavailable();
    for (const [i, id] of ids.entries()) {
      const ref = refs[i];
      if (
        ref === undefined ||
        byId.has(id) ||
        !graph.recordReferences.some((r) => r.ref === ref && r.modelRef === modelRef)
      )
        unavailable();
      byId.set(id, { ref, modelRef });
    }
  }
  const allowed = new Set(graph.models.map((m) => m.ref));
  const seen = new Set<string>();
  // Validate the entire explicit selection before touching the record reader.
  for (const selection of options.selections) {
    if (!allowed.has(selection.modelRef) || seen.has(selection.recordId) || !selection.recordId)
      unavailable();
    const selected = byId.get(selection.recordId);
    if (selected !== undefined && selected.modelRef !== selection.modelRef) unavailable();
    seen.add(selection.recordId);
  }
  const rows: {
    row: Fiche;
    data: Record<string, unknown>;
    definition: TemplateDefinition;
    modelRef: string;
    ref: string;
    scope: { mode: "global" } | { mode: "restricted"; links: "self"[] };
  }[] = [];
  const models = new Map<
    string,
    NonNullable<Awaited<ReturnType<ConfigurationGraphReader["findByKey"]>>>
  >();
  let bytes = 0;
  for (const selection of options.selections) {
    let model = models.get(selection.modelRef);
    if (model === undefined) {
      const found = await readers.models.findByKey(org, selection.modelRef);
      if (found === null || found.organizationId !== org || found.key !== selection.modelRef)
        unavailable();
      model = found;
      models.set(selection.modelRef, model);
    }
    const row = await readers.records.findEligible(org, linkId, model.id, selection.recordId);
    if (
      row === null ||
      row.id !== selection.recordId ||
      row.organizationId !== org ||
      row.ficheCollecteId !== model.id ||
      row.archivee ||
      row.conversationId !== null ||
      row.prospectId !== null ||
      row.configId != null ||
      row.conversationFicheInstanceId != null ||
      row.ficheInstanceKey != null ||
      row.legacyId != null ||
      row.legacyKind != null
    )
      unavailable();
    const global =
      row.scopeMode === "global" ||
      (row.scopeMode === "inherit" && (model.scopeMode ?? "global") === "global");
    const local =
      (row.scopeMode === "restricted" && row.chatLinkIds?.includes(linkId)) ||
      (row.scopeMode === "inherit" && model.chatLinkIds?.includes(linkId));
    if (!global && !local) unavailable();
    const definition = row.definition;
    if (
      definition == null ||
      definition.key !== model.key ||
      (definition.sourceFicheId !== undefined && definition.sourceFicheId !== model.id)
    )
      unavailable();
    // Bound the aggregate before rebuilding the graph or traversing nested data.
    bytes += new TextEncoder().encode(JSON.stringify([definition, row.data])).length;
    if (bytes > BUNDLE_LIMITS.bytes) unavailable();
    const { portable } = await projectData(definition, row.data, assetProjection);
    if (row.qualificationStatusKey != null) {
      const status = findFicheStatus(definition.statuses, row.qualificationStatusKey);
      if (status === null || status.archivedAt !== null) unavailable();
    }
    rows.push({
      row,
      data: portable,
      definition,
      modelRef: model.key,
      ref: byId.get(row.id)?.ref ?? `record-data-${rows.length + 1}`,
      scope: global ? { mode: "global" } : { mode: "restricted", links: ["self"] },
    });
  }
  const enriched = await rebuild(rows.map((r) => r.definition));
  if (
    JSON.stringify(graph.recordReferences) !== JSON.stringify(enriched.recordReferences) ||
    enriched.recordSnapshots.length !== rows.length
  )
    unavailable();
  const records = rows.map(({ row, data, ref, modelRef, scope }, i) => {
    const definitionSnapshot = enriched.recordSnapshots[i];
    if (definitionSnapshot === undefined) return unavailable();
    return {
      ref,
      modelRef,
      definitionSnapshot,
      ...(definitionSnapshot.sourceModelVersionRef === undefined
        ? {}
        : { modelVersionRef: definitionSnapshot.sourceModelVersionRef }),
      data,
      scope,
      qualificationStatusKey: row.qualificationStatusKey ?? null,
      archivee: false,
    };
  });
  const delivered = new Set(records.map((r) => r.ref));
  const recordReferences = enriched.recordReferences.filter((r) => !delivered.has(r.ref));
  const assets = assetProjection.assets();
  return {
    records,
    assets,
    graph: {
      ...enriched,
      recordReferences,
      warnings: enriched.warnings
        .filter((w) => w.code !== "records_not_included")
        .concat(
          recordReferences.length
            ? [
                {
                  code: "records_not_included",
                  path: "/dependencies/recordReferences",
                  message: "Certaines sélections restent à résoudre dans l’organisation cible.",
                },
              ]
            : [],
        )
        .concat(
          assets.length > 0
            ? [
                {
                  code: "record_assets_required",
                  path: "/dependencies/assets",
                  message:
                    "Fichiers de fiches à fournir lors de la résolution ; le JSON ne transporte pas les octets.",
                },
              ]
            : [],
        ),
    },
  };
}
