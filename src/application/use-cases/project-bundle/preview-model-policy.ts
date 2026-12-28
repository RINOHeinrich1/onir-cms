import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import {
  parseRetrieval,
  resolveModelRetrieval,
  searchV2FieldsValid,
  unsupportedRetrievalFieldsForPersistence,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import { isFicheReferenceFieldType } from "@/domain/entities/chat-template";
import type {
  ProjectModelDefinition,
  ProjectRecordSnapshot,
  ProjectResolutionDiagnostic,
  ProjectRetrievalPreview,
  ProjectScope,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";
import { SEARCH_V2_LIMITS } from "@/domain/search-v2/search-operators";

export type AddDiagnostic = (
  code: string,
  path: string,
  kind?: ProjectResolutionDiagnostic["kind"],
) => void;

export const advancedRetrieval = (mode: unknown) =>
  mode === "search_v2" || mode === "search_v3" || mode === "search_v4";

export function scopeVisible(scope: ProjectScope): boolean {
  return (
    scope.mode === "global" ||
    (scope.mode === "restricted" && scope.links?.includes("self") === true)
  );
}
export function scopeConsistent(scope: ProjectScope): boolean {
  return scope.mode === "restricted" || !scope.links?.length;
}

/** Pure check using the native parser and runtime field capabilities.
 * Never writes a normalized retrieval back to the portable spec. */
export function inspectRetrieval(
  definition: ProjectModelDefinition,
  path: string,
  diagnostic: AddDiagnostic,
): {
  preview: ProjectRetrievalPreview;
  fields: readonly string[];
} {
  const raw = definition.retrieval;
  const parsed = parseRetrieval(raw);
  if (!parsed) {
    // The existing parser allows an empty legacy index. The runtime defaults
    // to a generated index, which is not an explicitly requested policy.
    if (raw !== undefined && advancedRetrieval((raw as { mode?: unknown }).mode)) {
      diagnostic("model_retrieval_invalid", path, "blocking");
      return { preview: { mode: null, state: "blocked" }, fields: [] };
    }
    const fallback = resolveModelRetrieval({ fields: [...definition.fields] });
    diagnostic("model_retrieval_default_review_required", path);
    return {
      preview: { mode: fallback.mode, state: "default_review" },
      fields: fallback.indexFields.map((f) => f.name),
    };
  }
  const advanced = advancedRetrieval(parsed.mode);
  // Search V3/V4 use the Search V2 runtime reader, but the existing save path
  // also requires indexable field types for those modes.
  if (
    !searchV2FieldsValid(parsed, [...definition.fields]) ||
    unsupportedRetrievalFieldsForPersistence(parsed, definition.fields).length > 0 ||
    new Set(parsed.indexFields.map((f) => f.name)).size !== parsed.indexFields.length
  ) {
    diagnostic("model_retrieval_fields_incompatible", path, "blocking");
    return { preview: { mode: parsed.mode, state: "blocked" }, fields: [] };
  }
  // Runtime limits are independent from a model's declared configuration.
  // Excess advanced fields require review; never promise all can be planned.
  if (advanced && parsed.indexFields.length > SEARCH_V2_LIMITS.fields) {
    diagnostic("model_retrieval_field_budget_review_required", path);
  }
  const declared = raw as Readonly<Record<string, unknown>>;
  const normalized = parsed as unknown as Readonly<Record<string, unknown>>;
  const changed = Object.keys(declared).some(
    (key) => canonicalBundleJson(declared[key]) !== canonicalBundleJson(normalized[key] ?? null),
  );
  if (changed) diagnostic("model_retrieval_normalization_review_required", path);
  return {
    preview: { mode: parsed.mode, state: changed ? "normalization_review" : "declared" },
    fields: parsed.indexFields.map((f) => f.name),
  };
}

/** B1 checks cycles/depth and references. Native ownership additionally
 * prohibits an owner model as a submodel, including historical definitions. */
export function inspectModelComposition(spec: ProjectSpec, diagnostic: AddDiagnostic) {
  const byKey = new Map(spec.dependencies.models.map((m) => [m.definition.key, m]));
  const byRef = new Map(spec.dependencies.models.map((m) => [m.ref, m]));
  const blocked = new Set<string>();
  const checkChildren = (fields: ProjectModelDefinition["fields"], path: string) => {
    let bad = false;
    for (const [i, field] of fields.entries()) {
      if (!isFicheReferenceFieldType(field.type)) continue;
      const child = field.ficheKey === undefined ? undefined : byKey.get(field.ficheKey);
      if (child?.ownershipPolicy === "owner" || child?.ownershipPolicy === "legacy_unknown") {
        diagnostic("model_private_submodel_incompatible", `${path}/${i}`, "blocking");
        bad = true;
      }
    }
    return bad;
  };
  for (const [i, model] of spec.dependencies.models.entries()) {
    if (checkChildren(model.definition.fields, `/spec/dependencies/models/${i}/definition/fields`))
      blocked.add(model.ref);
  }
  for (const [i, version] of spec.dependencies.modelVersions.entries()) {
    if (
      checkChildren(
        version.definition.fields,
        `/spec/dependencies/modelVersions/${i}/definition/fields`,
      )
    )
      blocked.add(version.modelRef);
  }
  const snapshot = (s: ProjectRecordSnapshot, path: string, root: boolean) => {
    const source = s.sourceModelRef === undefined ? undefined : byRef.get(s.sourceModelRef);
    if (source && source.definition.key !== s.key)
      diagnostic("snapshot_source_key_incompatible", path, "blocking");
    const model = byKey.get(s.key);
    if (
      (model?.ownershipPolicy === "owner" || source?.ownershipPolicy === "owner") &&
      s.fields.some((f) => f.name === "owner_id")
    )
      diagnostic("owner_snapshot_reserved_field", path, "blocking");
    if (
      !root &&
      (model?.ownershipPolicy === "owner" ||
        model?.ownershipPolicy === "legacy_unknown" ||
        source?.ownershipPolicy === "owner" ||
        source?.ownershipPolicy === "legacy_unknown")
    )
      diagnostic("model_private_subsnapshot_incompatible", path, "blocking");
    checkChildren(s.fields, `${path}/fields`);
    for (const [i, child] of (s.subFiches ?? []).entries())
      snapshot(child, `${path}/subFiches/${i}`, false);
  };
  for (const [i, s] of spec.project.config.fiches.entries())
    snapshot(s, `/spec/project/config/fiches/${i}`, true);
  for (const [i, r] of spec.records.entries()) {
    if (!r.definitionSnapshot) continue;
    const path = `/spec/records/${i}/definitionSnapshot`;
    if (byRef.get(r.modelRef)?.definition.key !== r.definitionSnapshot.key)
      diagnostic("record_snapshot_key_incompatible", path, "blocking");
    snapshot(r.definitionSnapshot, path, true);
  }
  return blocked;
}

/** The owner gate considers the entire catalog, not just the FROM model. */
export function ownerSurfaceAllowed(
  spec: ProjectSpec,
  surface: "page" | "widget" | "chat",
): boolean {
  return (
    surface !== "widget" &&
    spec.project.channels.page.identificationMode === "registered" &&
    spec.project.registration.kind === "explicit" &&
    spec.project.registration.profileModelRef !== null &&
    !spec.project.channels.widget.enabled
  );
}
