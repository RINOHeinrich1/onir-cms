import { type Actor, organizationOf } from "@/application/actor";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { listSourceFieldPaths } from "@/domain/conversation-source-fields";
import { parseChatbotConfigForPersistence } from "@/domain/entities/chatbot-config";
import { parseChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { findFicheStatus } from "@/domain/entities/fiche-status";
import type { ProjectDecision } from "@/domain/project-bundle/decision-draft";
import type {
  ProjectFunctionalItem,
  ProjectFunctionalResolution,
} from "@/domain/project-bundle/functional-resolution";
import { validatedCatalogManifest } from "@/domain/project-template-catalog";
import { validateTemplateData } from "@/domain/validate-template-data";
import { decisionDigest } from "./decision-proposals";
import { FunctionalMappingRequired, functionalModels } from "./functional-models";
import { previewBindings } from "./preview-bindings";
import type { ProjectPreviewDependencies } from "./preview-resolution";
import { inspectViewConsumer } from "./preview-view-consumers";
import { previewViews } from "./preview-views";
import { inspectProjectStructure, type StructuralTarget } from "./resolve-structure";

const kinds = new Set([
  "project",
  "record",
  "source_model",
  "source_resource",
  "legacy_sources",
  "view",
  "attachment",
  "binding",
]);
const same = (a: unknown, b: unknown) => canonicalBundleJson(a) === canonicalBundleJson(b);

/** B1 validates resource kind/constraints/placement. Here the same inert URL
 * projection is used only for native data shape validation on the target.
 * Neither resource bytes nor external URLs are fetched or validated online. */
function projectData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(projectData);
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Object.keys(obj).length === 1 && typeof obj.$asset === "string")
      return `https://example.invalid/asset/${encodeURIComponent(obj.$asset)}`;
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, projectData(v)]));
  }
  return value;
}

export async function resolveProjectFunctional(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
) {
  const result = await inspectProjectFunctional(deps, actor, text);
  return result.ok
    ? {
        ok: true as const,
        preview: result.preview,
        draft: result.draft,
        structure: result.structure,
        functional: result.functional,
      }
    : result;
}

/** C3-B2: fresh dependency/decision/structure computation, then pure native
 * validation over captured facts. No additional reader, writer or provider.
 * Public output contains only portable subject and diagnostic codes. */
export async function inspectProjectFunctional(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
) {
  const result = await inspectProjectStructure(deps, actor, text);
  if (!result.ok) return result;
  deps.observe?.("functional");
  const { spec, preview, draft, structure, structuralFacts, structuralTargets } = result;
  const organizationId = organizationOf(actor);
  const targetMap = new Map(structuralTargets.map((x) => [JSON.stringify(x.subject), x.target]));
  const lookup = (kind: StructuralTarget["kind"], ref: string) =>
    targetMap.get(JSON.stringify({ kind, ref }));
  const models = functionalModels(spec, structuralFacts, organizationId, lookup);
  const items = new Map<string, ProjectFunctionalItem>();
  const bySubject = new Map<string, ProjectDecision>();
  const checked = (subject: ProjectDecision["subject"]) =>
    items.get(JSON.stringify(subject))?.state === "candidate_checked";
  const set = (
    subject: ProjectDecision["subject"],
    state: ProjectFunctionalItem["state"],
    code: string,
  ) => {
    const key = JSON.stringify(subject);
    const item = items.get(key);
    if (item) items.set(key, { ...item, state, code });
  };
  const eligible = (subject: ProjectDecision["subject"]) => {
    const d = bySubject.get(JSON.stringify(subject));
    return draft.status !== "blocked" && (d?.state === "selected" || d?.state === "automatic");
  };
  for (const d of draft.decisions) {
    if (!kinds.has(d.subject.kind)) continue;
    const key = JSON.stringify(d.subject);
    bySubject.set(key, d);
    const state =
      draft.status === "blocked" || d.state === "blocked"
        ? "blocked"
        : d.state === "choice_required"
          ? "choice_required"
          : "resolution_required";
    items.set(key, {
      key: d.key,
      subject: d.subject,
      action: d.action,
      state,
      code:
        state === "blocked"
          ? "functional_draft_blocked"
          : state === "choice_required"
            ? "functional_choice_required"
            : "functional_dependency_required",
    });
  }
  const projectSubject = { kind: "project" } as const;
  if (eligible(projectSubject)) {
    if (preview.access.nativeFields === "review")
      set(projectSubject, "resolution_required", "project_field_normalization_review_required");
    else set(projectSubject, "candidate_checked", "project_inactive_candidate_only");
  } else if (
    spec.project.type === "specifique" &&
    items.get(JSON.stringify(projectSubject))?.state === "resolution_required"
  )
    set(projectSubject, "resolution_required", "local_app_user_binding_required");
  for (const r of spec.dependencies.recordReferences)
    if (items.get(JSON.stringify({ kind: "record", ref: r.ref }))?.state === "resolution_required")
      set(
        { kind: "record", ref: r.ref },
        "resolution_required",
        "record_explicit_mapping_required",
      );
  for (const r of spec.dependencies.sourceResources)
    if (
      items.get(JSON.stringify({ kind: "source_resource", ref: r.ref }))?.state ===
      "resolution_required"
    )
      set(
        { kind: "source_resource", ref: r.ref },
        "resolution_required",
        "source_resource_explicit_mapping_required",
      );
  for (const a of spec.attachments)
    if (
      a.kind === "external" &&
      items.get(JSON.stringify({ kind: "attachment", ref: a.ref }))?.state === "resolution_required"
    )
      set(
        { kind: "attachment", ref: a.ref },
        "resolution_required",
        "external_attachment_explicit_mapping_required",
      );
  // Delivered rows are candidates only. Opaque references are never looked up.
  for (const record of spec.records) {
    const subject = { kind: "record", ref: record.ref } as const;
    if (!eligible(subject)) continue;
    try {
      const definition = await models.recordDefinition(record);
      const data = projectData(record.data);
      const validated = validateTemplateData(definition, data, {}, true);
      const status =
        typeof record.qualificationStatusKey === "string"
          ? findFicheStatus(definition.statuses, record.qualificationStatusKey)
          : undefined;
      if (
        !validated.ok ||
        (typeof record.qualificationStatusKey === "string" &&
          (!status || status.archivedAt != null))
      )
        set(subject, "blocked", "record_native_validation_failed");
      else if (!same(data, validated.value))
        set(subject, "resolution_required", "record_normalization_review_required");
      else set(subject, "candidate_checked", "record_shape_checked_resources_pending");
    } catch (error) {
      if (!(error instanceof FunctionalMappingRequired)) throw error;
      set(subject, "resolution_required", "record_model_or_snapshot_target_required");
    }
  }
  const selectedRecords = (refs: readonly string[], ref?: string) =>
    refs.every(
      (r) =>
        spec.records.some(
          (record) => record.ref === r && (ref === undefined || record.modelRef === ref),
        ) && checked({ kind: "record", ref: r }),
    );
  const selectedModels = spec.dependencies.models.flatMap((m) => {
    const native = models.current(m.ref);
    return native ? [native] : [];
  });
  const unified: Record<string, unknown> = Object.create(null);
  for (const [ref, source] of Object.entries(
    spec.project.config.informationSources.dataSources.models,
  )) {
    const subject = { kind: "source_model", ref } as const;
    if (!eligible(subject)) continue;
    // Exact current schema/retrieval, ACL and owner policy were checked by
    // C2/B1. Disabled/empty source selections must also retain their refs.
    const model = models.current(ref);
    if (!model || !selectedRecords(source.recordRefs ?? [], ref))
      set(subject, "resolution_required", "source_model_or_record_target_required");
    else if (
      preview.diagnostics.some(
        (d) =>
          d.code === "source_nested_field_policy_review_required" &&
          d.path ===
            `/spec/project/config/informationSources/dataSources/models/${ref.replace(/~/g, "~0").replace(/\//g, "~1")}/fieldUsage`,
      )
    )
      set(subject, "resolution_required", "source_nested_field_policy_review_required");
    else {
      const paths = new Set(listSourceFieldPaths(model, selectedModels).map((field) => field.path));
      const projected = {
        enabled: source.enabled,
        mode: source.mode,
        fieldUsage: source.fieldUsage,
        ficheIds: (source.recordRefs ?? []).map((r) => `record:${r}`),
      };
      const native = parseChatbotInformationSources({
        dataSources: { models: { [model.key]: projected } },
      });
      if (Object.keys(source.fieldUsage).some((field) => !paths.has(field)) || !native.ok)
        set(subject, "blocked", "source_native_policy_invalid");
      else if (!same(native.value.dataSources?.models[model.key], projected))
        set(subject, "resolution_required", "source_normalization_review_required");
      else {
        unified[model.key] = projected;
        set(subject, "candidate_checked", "source_policy_preserved_runtime_pending");
      }
    }
  }
  const legacy = spec.project.legacySources;
  const legacySubject = { kind: "legacy_sources" } as const;
  if (legacy.kind === "explicit" && eligible(legacySubject)) {
    const unresolved =
      legacy.fiches.modelRefs.some((ref) => !models.current(ref)) ||
      // Historical wildcard knowledge/media scopes have no declared native
      // inventory in the portable contract. Do not silently adopt local data.
      (legacy.connaissances.enabled && legacy.connaissances.selection.mode === "all") ||
      (legacy.medias.enabled && legacy.medias.selection.mode === "all") ||
      legacy.connaissances.selection.refs.length > 0 ||
      legacy.medias.selection.refs.length > 0 ||
      Object.entries(legacy.modelSources ?? {}).some(
        ([kind, s]) =>
          !selectedRecords(s.recordRefs) ||
          (s.enabled && !selectedModels.some((m) => m.key === kind)),
      ) ||
      preview.diagnostics.some((d) => d.code === "legacy_fiche_status_unresolved");
    set(
      legacySubject,
      unresolved ? "resolution_required" : "candidate_checked",
      unresolved ? "legacy_source_target_required" : "legacy_source_policy_preserved",
    );
  }
  // Native recompilation uses actual selected current model IDs, or synthetic
  // identities for new candidates. No SQL or runtime values are returned.
  const graph = previewViews({
    spec,
    models: preview.models,
    organizationId,
    chatViewsEnabled: deps.chatViewsEnabled === true,
    resolveCurrentModel: models.resolveCurrentModel,
    diagnostic: () => {},
  });
  for (const view of graph.views) {
    const subject = { kind: "view", ref: view.ref } as const;
    if (!eligible(subject)) continue;
    set(
      subject,
      view.state === "compiled_review"
        ? "candidate_checked"
        : view.state === "blocked"
          ? "blocked"
          : "resolution_required",
      view.state === "compiled_review"
        ? "view_native_shape_compiled_runtime_pending"
        : view.state === "blocked"
          ? "view_native_compile_failed"
          : "view_current_target_required",
    );
  }
  for (const a of spec.attachments) {
    const subject = { kind: "attachment", ref: a.ref } as const;
    if (!eligible(subject) || a.kind !== "declared") continue;
    const view = spec.businessViews.find((v) => v.ref === a.viewRef);
    const native = graph.attachments.find((x) => x.ref === a.ref);
    if (
      !checked({ kind: "view", ref: a.viewRef }) ||
      !view ||
      !native ||
      native.state === "mapping_required"
    )
      set(subject, "resolution_required", "attachment_view_target_required");
    else if (native.state === "blocked")
      set(subject, "blocked", "attachment_native_policy_invalid");
    else if (
      a.enabled &&
      a.surfaces.includes("chat") &&
      inspectViewConsumer({ spec, view, attachment: a, surface: "chat" }) !== "checked"
    )
      set(subject, "resolution_required", "attachment_chat_consumer_required");
    else
      set(
        subject,
        "candidate_checked",
        a.enabled
          ? "attachment_policy_checked_publication_pending"
          : "attachment_disabled_preserved",
      );
  }
  // Rerun the same native mapping/compiler on exact selected manifests and
  // captured default metadata; no second snapshot or database reader.
  const templates = new Map(
    spec.dependencies.templates.flatMap((dep) => {
      const selected = lookup("template", dep.ref);
      const row = structuralFacts.templates.get(dep.ref);
      const manifest = row && validatedCatalogManifest(row);
      return selected?.kind === "template" &&
        row &&
        manifest &&
        selected.versionId === row.versionId
        ? [[dep.ref, { manifest, versionId: row.versionId }] as const]
        : [];
    }),
  );
  const bindings = await previewBindings({
    spec,
    actor,
    organizationId,
    models: preview.models,
    graph,
    templates: preview.templates,
    targets: templates,
    capturedDefaults: structuralFacts.bindingDefaults,
    resolveCurrentModel: models.resolveCurrentModel,
    diagnostic: () => {},
  });
  for (const b of preview.viewGraph.bindings) {
    const subject = {
      kind: "binding",
      ref: b.templateRef,
      surface: b.surface,
      contractKey: b.contractKey,
    } as const;
    if (!eligible(subject)) continue;
    const actual = bindings.bindings.find(
      (x) =>
        x.templateRef === b.templateRef &&
        x.surface === b.surface &&
        x.contractKey === b.contractKey,
    );
    const declared = spec.bindings.find(
      (x) =>
        x.templateRef === b.templateRef &&
        x.surface === b.surface &&
        x.contractKey === b.contractKey,
    );
    if (
      !templates.has(b.templateRef) ||
      !actual ||
      (declared?.mode === "business_view" &&
        (!declared.attachmentRef || !checked({ kind: "attachment", ref: declared.attachmentRef })))
    )
      set(subject, "resolution_required", "binding_selected_target_required");
    else if (actual.state === "blocked")
      set(subject, "blocked", "binding_native_validation_failed");
    else if (actual.state !== b.state || actual.state === "mapping_required")
      set(subject, "resolution_required", "binding_native_mapping_required");
    else
      set(
        subject,
        "candidate_checked",
        actual.state === "mask_default_review"
          ? "binding_default_mask_candidate"
          : actual.state === "unbound_review"
            ? "binding_unbound_preserved"
            : "binding_native_shape_checked_publication_pending",
      );
  }
  // A native config projection, never a persisted object. No UUID reserved
  // for delivered rows; the symbolic record refs are validation-only.
  let configState: ProjectFunctionalItem["state"] =
    draft.status === "blocked" ? "blocked" : "resolution_required";
  let configCode =
    configState === "blocked" ? "functional_draft_blocked" : "configuration_dependencies_required";
  if (
    draft.status !== "blocked" &&
    checked(legacySubject) &&
    Object.keys(spec.project.config.informationSources.dataSources.models).every((ref) =>
      checked({ kind: "source_model", ref }),
    )
  ) {
    try {
      const config = spec.project.config;
      const native = parseChatbotConfigForPersistence({
        ...config,
        fiches: config.fiches.map(models.snapshot),
        informationSources: { dataSources: { models: unified } },
      });
      if (!native.ok) {
        configState = "blocked";
        configCode = "configuration_native_validation_failed";
      } else if (!same(native.value.informationSources?.dataSources?.models, unified)) {
        configState = "resolution_required";
        configCode = "configuration_source_normalization_review_required";
      } else {
        configState = "candidate_checked";
        configCode = "configuration_native_shape_checked";
      }
    } catch (error) {
      if (!(error instanceof FunctionalMappingRequired)) throw error;
    }
  }
  const configSubject = { kind: "configuration" } as const;
  const ordered: ProjectFunctionalItem[] = [
    ...items.values(),
    {
      key: decisionDigest(["onir.project.functional.subject.v1", configSubject]),
      subject: configSubject,
      action: null,
      state: configState,
      code: configCode,
    },
  ];
  const status =
    draft.status === "blocked" ||
    structure.status === "blocked" ||
    ordered.some((x) => x.state === "blocked")
      ? "blocked"
      : structure.status === "choices_required" ||
          ordered.some((x) => x.state === "choice_required")
        ? "choices_required"
        : structure.status === "resolution_required" ||
            ordered.some((x) => x.state === "resolution_required")
          ? "resolution_required"
          : "candidates_checked";
  const functional: ProjectFunctionalResolution = {
    functionalVersion: 1,
    stage: "functional_resolution",
    status,
    readyToProvision: false,
    basisHash: draft.basisHash,
    draftHash: draft.draftHash,
    structuralHash: structure.structuralHash,
    functionalHash: decisionDigest({
      domain: "onir.project.functional.candidates.v1",
      structureHash: structure.structuralHash,
      status,
      items: ordered,
    }),
    items: ordered,
  };
  return { ...result, functional };
}
