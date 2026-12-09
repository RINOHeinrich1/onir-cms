import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { isExternalSourceUrl } from "@/domain/conversation-sources";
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
function checkData(definition: TemplateDefinition, data: Record<string, unknown>, depth = 0): void {
  if (depth > 3) unavailable();
  for (const [key, value] of Object.entries(data)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) unavailable();
    const field = definition.fields.find((f) => f.name === key);
    if (field === undefined) unavailable(); // no silent loss of unknown legacy fields
    if (value === null) continue;
    if (field.type === "fiche" || field.type === "tableau_de_fiches") {
      const child = definition.subFiches?.find((s) => s.key === field.ficheKey);
      if (child === undefined) unavailable();
      if (field.type === "fiche" && obj(value)) checkData(child, value, depth + 1);
      else if (field.type === "tableau_de_fiches" && Array.isArray(value)) {
        for (const row of value) {
          if (!obj(row)) unavailable();
          checkData(child, row, depth + 1);
        }
      } else unavailable();
    } else {
      const values = Array.isArray(value) ? value : [value];
      for (const entry of values) {
        if (entry !== null && !["string", "number", "boolean"].includes(typeof entry))
          unavailable();
        checkValue(entry);
        if (
          (field.type === "file" || field.type === "image") &&
          (typeof entry !== "string" || (entry.trim() !== "" && !isExternalSourceUrl(entry)))
        )
          throw new ValidationError("Ressource de fiche non portable : traitement B02.C2 requis");
      }
    }
  }
  if (!validateTemplateData(definition, data, {}, true).ok) unavailable();
}

/** Internal read-only component. Initial graph and rebuild must come from the
 * same authorized read snapshot. No implicit export for mode all; no assets
 * or customer collection histories. B02.D validates the final whole bundle. */
export async function exportRecordData(
  readers: { models: ConfigurationGraphReader; records: RecordExportReader },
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
    return { graph, records: [] };
  }
  assertCan(actor, "links:export_data");
  if (options.includeRecordAssets)
    throw new ValidationError("Export des assets de fiches non disponible dans B02.C1");
  if (options.selections.length > 500) unavailable();
  if (options.selections.length === 0) return { graph, records: [] };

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
    checkData(definition, row.data);
    if (row.qualificationStatusKey != null) {
      const status = findFicheStatus(definition.statuses, row.qualificationStatusKey);
      if (status === null || status.archivedAt !== null) unavailable();
    }
    rows.push({
      row,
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
  const records = rows.map(({ row, ref, modelRef, scope }, i) => {
    const definitionSnapshot = enriched.recordSnapshots[i];
    if (definitionSnapshot === undefined) return unavailable();
    return {
      ref,
      modelRef,
      definitionSnapshot,
      ...(definitionSnapshot.sourceModelVersionRef === undefined
        ? {}
        : { modelVersionRef: definitionSnapshot.sourceModelVersionRef }),
      data: row.data,
      scope,
      qualificationStatusKey: row.qualificationStatusKey ?? null,
      archivee: false,
    };
  });
  const delivered = new Set(records.map((r) => r.ref));
  const recordReferences = enriched.recordReferences.filter((r) => !delivered.has(r.ref));
  return {
    records,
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
        ),
    },
  };
}
