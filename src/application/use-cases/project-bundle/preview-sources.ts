import { type Actor, actorCan } from "@/application/actor";
import { listSourceFieldPaths, resolveSourcePathUsage } from "@/domain/conversation-source-fields";
import { parseChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { findFicheStatus } from "@/domain/entities/fiche-status";
import type {
  ProjectModelPreview,
  ProjectSourcesPreview,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";
import {
  type AddDiagnostic,
  advancedRetrieval,
  type inspectRetrieval,
  scopeConsistent,
  scopeVisible,
} from "./preview-model-policy";

const pointer = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");

/** Only metadata about declared dependencies. The spec has no trusted local
 * record/resource IDs. Never read or count rows, resolve a ref as a UUID,
 * expand selected to all, or execute a retrieval strategy. */
export function previewSources(input: {
  spec: ProjectSpec;
  actor: Actor;
  models: readonly ProjectModelPreview[];
  retrievals: ReadonlyMap<string, ReturnType<typeof inspectRetrieval>>;
  searchPilotEnabled: boolean;
  diagnostic: AddDiagnostic;
}): ProjectSourcesPreview {
  const { spec, actor, diagnostic } = input;
  const { dependencies: d, project: p } = spec;
  const models = new Map(d.models.map((m) => [m.ref, m]));
  const checked = new Map(input.models.map((m) => [m.ref, m]));
  const delivered = new Map(spec.records.map((r) => [r.ref, r]));
  const references = new Map(d.recordReferences.map((r) => [r.ref, r]));
  const canImportData = actorCan(actor, "links:import_data");
  const eligibleModel = (ref: string) => {
    const decision = checked.get(ref)?.decision;
    return decision === "create_candidate" || decision === "reuse_review";
  };
  const declaredDefinitions = d.models.map((m) => ({
    ...m.definition,
    fields: [...m.definition.fields],
  }));
  const recordStates = new Map<string, ProjectSourcesPreview["records"][number]>();
  for (const [i, record] of spec.records.entries()) {
    const path = `/spec/records/${i}`;
    const model = models.get(record.modelRef);
    const version = checked
      .get(record.modelRef)
      ?.versions.find((v) => v.ref === record.modelVersionRef);
    let state: ProjectSourcesPreview["records"][number]["state"] = record.archivee
      ? "archive_review"
      : "create_review";
    if (model?.ownershipPolicy !== "shared" || !scopeConsistent(record.scope)) {
      diagnostic("record_portability_policy_incompatible", path, "blocking");
      state = "blocked";
    } else if (!canImportData) {
      diagnostic("record_import_forbidden", path, "blocking");
      state = "blocked";
    } else if (
      checked.get(record.modelRef)?.decision === "blocked" ||
      (record.definitionSnapshot && record.definitionSnapshot.key !== model.definition.key)
    ) {
      diagnostic("record_model_unavailable", path, "blocking");
      state = "blocked";
    } else {
      diagnostic("record_import_confirmation_required", path);
      if (!eligibleModel(record.modelRef)) diagnostic("record_model_choice_required", path);
      if (record.modelVersionRef && version?.state !== "structural_match")
        diagnostic("record_version_resolution_required", path);
      if (record.archivee) diagnostic("record_archive_confirmation_required", path);
      if (
        record.scope.mode === "global" ||
        (record.scope.mode === "inherit" && model.scope.mode === "global")
      )
        diagnostic("record_global_exposure_confirmation_required", path);
    }
    recordStates.set(record.ref, { ref: record.ref, modelRef: record.modelRef, state });
  }
  for (const [i, record] of d.recordReferences.entries()) {
    const path = `/spec/dependencies/recordReferences/${i}`;
    const model = models.get(record.modelRef);
    const forbidden = !canImportData || model?.ownershipPolicy !== "shared";
    diagnostic(
      forbidden ? "record_mapping_forbidden" : "record_explicit_mapping_required",
      path,
      forbidden ? "blocking" : "resolution_required",
    );
    if (!forbidden && checked.get(record.modelRef)?.decision !== "reuse_review")
      diagnostic("record_mapping_reused_model_required", path);
    recordStates.set(record.ref, {
      ref: record.ref,
      modelRef: record.modelRef,
      state: forbidden ? "blocked" : "mapping_required",
    });
  }
  const sources: ProjectSourcesPreview["models"][number][] = [];
  let advancedCount = 0;
  const registeredOnly =
    p.channels.page.identificationMode === "registered" && !p.channels.widget.enabled;
  const publicChannel =
    (p.channels.page.enabled && p.channels.page.identificationMode !== "internal") ||
    p.channels.widget.enabled;
  const ownerCollection = (items: typeof p.config.fiches): boolean =>
    items.some((s) =>
      s.sourceModelRef !== undefined
        ? models.get(s.sourceModelRef)?.ownershipPolicy === "owner"
        : d.models.some((m) => m.definition.key === s.key && m.ownershipPolicy === "owner"),
    );
  if (ownerCollection(p.config.fiches) && !registeredOnly)
    diagnostic("owner_collection_registered_required", "/spec/project/config/fiches", "blocking");

  for (const [ref, source] of Object.entries(p.config.informationSources.dataSources.models)) {
    const path = `/spec/project/config/informationSources/dataSources/models/${pointer(ref)}`;
    const model = models.get(ref);
    const retrieval = input.retrievals.get(ref);
    const recordRefs = [...(source.recordRefs ?? [])];
    let state: ProjectSourcesPreview["models"][number]["state"] = source.enabled
      ? "review"
      : "disabled";
    let blocked = false;
    const block = (code: string, at = path) => {
      diagnostic(code, at, "blocking");
      blocked = true;
    };
    const sourcePolicy = { ...source, ficheIds: recordRefs, fieldUsage: { ...source.fieldUsage } };
    const sourceSchema = declaredDefinitions.find((m) => m.key === model?.definition.key);
    const paths = sourceSchema ? listSourceFieldPaths(sourceSchema, declaredDefinitions) : [];
    const contextPaths = paths
      .filter((f) => resolveSourcePathUsage(sourcePolicy, f.path) !== "excluded")
      .map((f) => f.path);
    const publicPaths = paths
      .filter((f) => resolveSourcePathUsage(sourcePolicy, f.path) === "context_and_source")
      .map((f) => f.path);
    const searchableFields = (retrieval?.fields ?? []).filter((f) => contextPaths.includes(f));

    if (
      !model ||
      checked.get(ref)?.decision === "blocked" ||
      retrieval?.preview.state === "blocked"
    )
      block("source_model_unavailable");
    else if (!eligibleModel(ref)) diagnostic("source_model_choice_required", path);
    if (model?.ownershipPolicy === "owner") {
      // Only a subsequent registered actor may select their own live rows.
      // No static owner-record reference or fallback to shared is allowed.
      if (source.enabled && !registeredOnly) block("owner_source_registered_required");
      if (recordRefs.length) block("owner_source_static_records_forbidden");
      if (source.enabled) diagnostic("owner_runtime_actor_validation_required", path);
    }
    if (source.enabled && model && !scopeVisible(model.scope))
      block("source_model_scope_self_required");
    for (const [i, recordRef] of recordRefs.entries()) {
      const row = delivered.get(recordRef);
      const pointer = `${path}/recordRefs/${i}`;
      const decision = recordStates.get(recordRef);
      if (!decision || decision.state === "blocked") block("source_record_unresolved", pointer);
      if (
        row &&
        (row.archivee ||
          !scopeVisible(
            row.scope.mode === "inherit" ? (model?.scope ?? { mode: "none" }) : row.scope,
          ))
      )
        block("source_record_inaccessible", pointer);
    }
    if (source.enabled && !blocked) {
      if (source.mode === "selected" && recordRefs.length === 0) {
        state = "empty";
        diagnostic("source_selected_empty", path);
      } else if (contextPaths.length === 0 || searchableFields.length === 0) {
        state = "empty";
        diagnostic(
          contextPaths.length === 0 ? "source_no_allowed_fields" : "source_no_allowed_index_fields",
          path,
        );
      } else {
        diagnostic(
          source.mode === "all"
            ? "source_all_exposure_confirmation_required"
            : "source_selection_confirmation_required",
          path,
        );
        if (advancedRetrieval(retrieval?.preview.mode)) {
          advancedCount++;
          if (!publicChannel) block("source_advanced_retrieval_surface_unavailable");
          if (!input.searchPilotEnabled) block("source_advanced_retrieval_pilot_unavailable");
          diagnostic("source_advanced_retrieval_runtime_validation_required", path);
        }
      }
    }
    // A child's permission is bounded by its parent; do not silently elevate.
    if (
      Object.entries(source.fieldUsage).some(
        ([field, usage]) => resolveSourcePathUsage(sourcePolicy, field) !== usage,
      )
    )
      diagnostic("source_nested_field_policy_review_required", `${path}/fieldUsage`);
    sources.push({
      ref,
      enabled: source.enabled,
      mode: source.mode,
      recordRefs,
      state: blocked ? "blocked" : state,
      contextPaths,
      publicPaths,
      searchableFields,
      retrieval: retrieval?.preview ?? { mode: null, state: "blocked" },
    });
  }
  if (advancedCount > 1)
    diagnostic(
      "source_advanced_retrieval_turn_limit",
      "/spec/project/config/informationSources/dataSources",
      "blocking",
    );

  const legacy = p.legacySources;
  if (legacy.kind === "explicit") {
    const path = "/spec/project/legacySources";
    // Native persistence parser, validation-only projection with opaque refs.
    // The live runtime uses dataSources, never these historical settings.
    const parsed = parseChatbotInformationSources({
      fiches: {
        ...legacy.fiches,
        ficheTypes: legacy.fiches.modelRefs.map((ref) => models.get(ref)?.definition.key),
      },
      connaissances: {
        ...legacy.connaissances,
        selection: {
          mode: legacy.connaissances.selection.mode,
          ids: legacy.connaissances.selection.refs,
        },
      },
      medias: {
        ...legacy.medias,
        selection: { ...legacy.medias.selection, ids: legacy.medias.selection.refs },
      },
      ...(legacy.modelSources === null
        ? {}
        : {
            modelSources: Object.fromEntries(
              Object.entries(legacy.modelSources).map(([key, source]) => [
                key,
                { ...source, ficheIds: source.recordRefs },
              ]),
            ),
          }),
    });
    if (!parsed.ok) diagnostic("legacy_native_sources_incompatible", path, "blocking");
    if (
      legacy.fiches.enabled ||
      legacy.connaissances.enabled ||
      legacy.medias.enabled ||
      Object.values(legacy.flags).some(Boolean) ||
      legacy.modelSources !== null
    )
      diagnostic("legacy_sources_preservation_review_required", path);
    for (const [i, ref] of legacy.fiches.modelRefs.entries()) {
      if (!eligibleModel(ref))
        diagnostic("legacy_fiche_model_choice_required", `${path}/fiches/modelRefs/${i}`);
    }
    if (
      parsed.ok &&
      parsed.value.fiches.enabled &&
      parsed.value.fiches.statusMode === "hidden_fixed"
    ) {
      for (const [i, key] of parsed.value.fiches.fixedStatusKeys.entries()) {
        const statuses = legacy.fiches.modelRefs.flatMap((ref) => [
          ...(models.get(ref)?.definition.statuses ?? []),
        ]);
        const status = findFicheStatus(statuses, key);
        if (!status || !statuses.some((s) => s.key === key && s.archivedAt == null))
          diagnostic("legacy_fiche_status_unresolved", `${path}/fiches/fixedStatusKeys/${i}`);
      }
    }
    for (const [kind, selection] of Object.entries(legacy.modelSources ?? {})) {
      for (const [i, ref] of selection.recordRefs.entries()) {
        const row = delivered.get(ref) ?? references.get(ref);
        const model = row && models.get(row.modelRef);
        if (model?.definition.key !== kind || model.ownershipPolicy !== "shared")
          diagnostic(
            "legacy_record_model_incompatible",
            `${path}/modelSources/${kind}/recordRefs/${i}`,
            "blocking",
          );
        const selected = delivered.get(ref);
        if (
          selected &&
          (selected.archivee ||
            !scopeVisible(
              selected.scope.mode === "inherit"
                ? (model?.scope ?? { mode: "none" })
                : selected.scope,
            ))
        )
          diagnostic(
            "legacy_record_inaccessible",
            `${path}/modelSources/${kind}/recordRefs/${i}`,
            "blocking",
          );
      }
    }
  }

  return {
    runtime: "unified",
    legacy: legacy.kind === "explicit" ? "preserved_review" : "legacy_unknown",
    models: sources,
    records: [...recordStates.values()],
    resources: d.sourceResources.map((resource, i) => {
      diagnostic(
        "legacy_source_explicit_mapping_required",
        `/spec/dependencies/sourceResources/${i}`,
      );
      return { ref: resource.ref, kind: resource.kind, state: "mapping_required" };
    }),
  };
}
