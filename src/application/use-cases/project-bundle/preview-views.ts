import { buildBusinessViewCatalog } from "@/application/use-cases/business-views/catalog-loader";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import {
  type BusinessViewParameterDefinition,
  reservedParameterKind,
} from "@/domain/business-views/parameter-contract";
import { validateAttachmentConfiguration } from "@/domain/business-views/runtime-attachment";
import { serverSources } from "@/domain/business-views/runtime-context";
import { validateVisualizationSpec } from "@/domain/business-views/visualization";
import { type FicheCollecte, validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type {
  ProjectAttachmentPreview,
  ProjectModelPreview,
  ProjectSpec,
  ProjectViewPreview,
} from "@/domain/project-bundle/contracts";
import { compileBusinessViewPlan } from "@/infrastructure/db/business-views/compile-business-view";
import { type AddDiagnostic, ownerSurfaceAllowed, scopeVisible } from "./preview-model-policy";
import { inspectViewConsumer } from "./preview-view-consumers";

const structure = (d: Readonly<Record<string, unknown>>) => ({
  key: d.key,
  label: d.label,
  description: d.description,
  intent: d.intent,
  fields: d.fields,
  statuses: d.statuses,
  renderTemplate: d.renderTemplate,
  instructions: d.instructions,
});
const same = (a: unknown, b: unknown) => canonicalBundleJson(a) === canonicalBundleJson(b);

/** A native runtime catalog is current-model only. A matching historical
 * snapshot cannot stand in for the current model or silently widen its ACL.
 * IDs/version here are synthetic, exclusively for shape compilation. */
export function portableCurrentModel(
  spec: ProjectSpec,
  models: readonly ProjectModelPreview[],
  ref: string,
  versionRef: string,
  organizationId: string,
): { state: "checked"; model: FicheCollecte } | { state: "mapping_required" | "blocked" } {
  const definition = spec.dependencies.models.find((m) => m.ref === ref);
  const version = spec.dependencies.modelVersions.find(
    (v) => v.ref === versionRef && v.modelRef === ref,
  );
  const resolution = models.find((m) => m.ref === ref);
  if (
    !definition ||
    !version ||
    !resolution ||
    resolution.decision === "blocked" ||
    definition.ownershipPolicy === "legacy_unknown" ||
    !scopeVisible(definition.scope)
  )
    return { state: "blocked" };
  if (
    !same(structure(definition.definition), structure(version.definition)) ||
    resolution.decision === "collision" ||
    version.retrievalState === "legacy_unknown"
  )
    return { state: "mapping_required" };
  const normalized = validateFicheCollecte({
    ...definition.definition,
    ownershipPolicy: definition.ownershipPolicy,
  });
  if (!normalized.ok) return { state: "blocked" };
  // Native normalization is validation-only; C2-B already requires its review.
  return {
    state: "checked",
    model: {
      ...normalized.value,
      id: `model:${definition.definition.key}`,
      version: 1,
      organizationId,
      ownershipPolicy: definition.ownershipPolicy,
      scopeMode: definition.scope.mode,
      createdAt: "",
      updatedAt: "",
      createdBy: null,
    },
  };
}

// Test values are never populated from the actual user, org, query or bundle.
// No execution uses these synthetic values. Native validation still checks all
// definitions and variables. Constraints incompatible with this fixed sample
// need review instead of inventing a value or silently dropping the parameter.
const fakeId = "00000000-0000-4000-8000-000000000001";
function syntheticTests(
  definitions: readonly BusinessViewParameterDefinition[],
  input: Readonly<Record<string, unknown>>,
) {
  const trusted = serverSources(
    definitions,
    {
      organizationId: fakeId,
      appUserId: fakeId,
      linkId: fakeId,
      actorId: fakeId,
      conversationId: fakeId,
    },
    new Date("2030-01-15T00:00:00.000Z"),
  );
  const tests = { ...input };
  for (const d of definitions) {
    const source = reservedParameterKind(d.name);
    if (!source) continue;
    const value = trusted[source][d.name];
    if (value === undefined) return null;
    tests[d.name] = value;
  }
  return tests;
}

/** Optional trusted resolver for later functional compilation. */
export type CurrentModelResolver = (
  ref: string,
  versionRef: string,
) => ReturnType<typeof portableCurrentModel>;

/** Only DSL source/field references are remapped. Literal values, parameters,
 * and other strings (even if equal to a model ref) are never rewritten. */
function nativePlan(view: ProjectSpec["businessViews"][number], ids: ReadonlyMap<string, string>) {
  const plan = view.plan.plan;
  function fields(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(fields);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.kind === "literal") return node;
    if (node.kind === "field" && typeof node.modelId === "string")
      return { ...node, modelId: ids.get(node.modelId) ?? node.modelId };
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fields(v)]));
  }
  return {
    ...view.plan,
    plan: {
      ...plan,
      source: { modelId: ids.get(plan.source.modelId) ?? plan.source.modelId },
      ...(plan.select === undefined ? {} : { select: fields(plan.select) as typeof plan.select }),
      ...(plan.where === undefined ? {} : { where: fields(plan.where) as typeof plan.where }),
      ...(plan.groupBy === undefined
        ? {}
        : { groupBy: fields(plan.groupBy) as typeof plan.groupBy }),
      ...(plan.metrics === undefined
        ? {}
        : { metrics: fields(plan.metrics) as typeof plan.metrics }),
      ...(plan.having === undefined ? {} : { having: fields(plan.having) as typeof plan.having }),
    },
  };
}

export function previewViews(input: {
  spec: ProjectSpec;
  models: readonly ProjectModelPreview[];
  organizationId: string;
  chatViewsEnabled: boolean;
  resolveCurrentModel?: CurrentModelResolver;
  diagnostic: AddDiagnostic;
}) {
  const { spec, models, organizationId, diagnostic } = input;
  const views: ProjectViewPreview[] = [];
  for (const [i, view] of spec.businessViews.entries()) {
    const path = `/spec/businessViews/${i}`;
    const ownerScoped = view.scope.some(
      (s) =>
        spec.dependencies.models.find((m) => m.ref === s.modelRef)?.ownershipPolicy === "owner",
    );
    const scoped = view.scope.map((s) =>
      input.resolveCurrentModel
        ? input.resolveCurrentModel(s.modelRef, s.modelVersionRef)
        : portableCurrentModel(spec, models, s.modelRef, s.modelVersionRef, organizationId),
    );
    let state: ProjectViewPreview["state"] = "compiled_review";
    let columns: ProjectViewPreview["columns"] = [];
    let visualization: ProjectViewPreview["visualization"] = view.visualization
      ? "pending"
      : "none";
    const definitions = view.plan.plan.parameters ?? [];
    const tests = syntheticTests(definitions, view.plan.testVariables);
    if (scoped.some((x) => x.state === "blocked")) {
      diagnostic("view_scope_forbidden", path, "blocking");
      state = "blocked";
    } else if (scoped.some((x) => x.state !== "checked") || !tests) {
      diagnostic(
        tests ? "view_current_model_mapping_required" : "view_reserved_fixture_review_required",
        path,
      );
      state = "mapping_required";
    } else {
      const catalog = buildBusinessViewCatalog(
        organizationId,
        scoped.flatMap((x) => (x.state === "checked" ? [x.model] : [])),
      );
      const ids = new Map(
        scoped.flatMap((x, i) => {
          const dep = spec.dependencies.models.find((m) => m.ref === view.scope[i]?.modelRef);
          return x.state === "checked" && dep
            ? [[`model:${dep.definition.key}`, x.model.id] as const]
            : [];
        }),
      );
      const compiled = compileBusinessViewPlan({
        plan: {
          ...(input.resolveCurrentModel ? nativePlan(view, ids) : view.plan),
          testVariables: tests,
        },
        catalog,
        organizationId,
      });
      if (!compiled.ok) {
        // A sample violating an otherwise valid reserved definition is not
        // evidence that the actual server value will be invalid.
        const reservedOnly =
          compiled.errors.length > 0 &&
          compiled.errors.every(
            (e) =>
              e.code === "INVALID_TEST_VARIABLE" &&
              definitions.some(
                (d) => reservedParameterKind(d.name) && e.path === `testVariables.${d.name}`,
              ),
          );
        if (reservedOnly) {
          diagnostic("view_reserved_fixture_review_required", path);
          state = "mapping_required";
        } else {
          diagnostic("view_native_compile_failed", path, "blocking");
          for (const error of compiled.errors)
            diagnostic(`view_native_${error.code.toLowerCase()}`, path, "blocking");
          state = "blocked";
        }
      } else {
        columns = compiled.value.outputColumns.map((c) => ({ key: c.alias, type: c.type }));
        if (new Set(columns.map((c) => c.key)).size !== columns.length) {
          diagnostic("view_output_columns_ambiguous", path, "blocking");
          state = "blocked";
        }
        if (view.visualization) {
          const cardinality = ["metric", "gauge", "bullet"].includes(view.visualization.kind)
            ? 1
            : 2;
          const checked = validateVisualizationSpec(view.visualization, columns, cardinality);
          visualization = checked.ok ? "shape_checked" : "blocked";
          if (!checked.ok) {
            diagnostic("view_visualization_shape_invalid", `${path}/visualization`, "blocking");
            state = "blocked";
          } else diagnostic("view_visualization_result_review_required", `${path}/visualization`);
        }
        // The source contract version is provenance; it cannot pin a new local
        // contract. No reuse by title, no DB lookup or publication here.
        diagnostic("view_native_recompile_and_test_required", path);
        diagnostic("view_local_contract_publication_required", path);
        if (ownerScoped) diagnostic("view_owner_runtime_session_required", path);
      }
    }
    views.push({ ref: view.ref, state, ownerScoped, columns, visualization });
  }

  const attachments: ProjectAttachmentPreview[] = [];
  const counts = new Map<string, number>();
  for (const a of spec.attachments)
    if (a.kind === "declared") counts.set(a.viewRef, (counts.get(a.viewRef) ?? 0) + 1);
  for (const [i, a] of spec.attachments.entries()) {
    const path = `/spec/attachments/${i}`;
    if (a.kind === "external") {
      diagnostic("binding_view_target_required", path);
      diagnostic("external_attachment_project_policy_review_required", path);
      attachments.push({ ref: a.ref, kind: a.kind, state: "mapping_required" });
      continue;
    }
    const view = spec.businessViews.find((v) => v.ref === a.viewRef);
    const compiled = views.find((v) => v.ref === a.viewRef);
    let state: ProjectAttachmentPreview["state"] = a.enabled ? "review" : "disabled";
    function block(code: string) {
      state = "blocked";
      diagnostic(code, path, "blocking");
    }
    const duplicate = (counts.get(a.viewRef) ?? 0) > 1;
    if (duplicate) block("attachment_duplicate_view_project");
    if (!view || !compiled || compiled.state === "blocked") block("attachment_view_unresolved");
    else if (compiled.state === "mapping_required") {
      if (!duplicate) state = "mapping_required";
      diagnostic("attachment_view_mapping_required", path);
    } else {
      const definitions = view.plan.plan.parameters ?? [];
      if (
        validateAttachmentConfiguration({
          ...a,
          definitions,
          viewColumns: compiled.columns.map((c) => c.key),
        }).length
      )
        block("attachment_native_policy_invalid");
      if (a.enabled) {
        for (const surface of a.surfaces) {
          if (compiled.ownerScoped && !ownerSurfaceAllowed(spec, surface))
            block("attachment_owner_surface_forbidden");
          if (surface === "chat") {
            if (!input.chatViewsEnabled) block("attachment_chat_feature_unavailable");
            const consumer = inspectViewConsumer({ spec, view, attachment: a, surface });
            if (consumer === "blocked") block("attachment_chat_parameter_conflict");
            if (consumer === "mapping_required")
              diagnostic("attachment_chat_parameter_review_required", path);
          }
          if (
            surface === "chat" &&
            !spec.project.channels.page.enabled &&
            !spec.project.channels.widget.enabled
          )
            diagnostic("attachment_chat_public_surface_review_required", path);
        }
        if (compiled.ownerScoped && a.cacheTtlSeconds > 0)
          diagnostic("attachment_owner_cache_bypassed", path);
        diagnostic("attachment_exposure_confirmation_required", path);
      }
      diagnostic("attachment_native_revalidation_required", path);
    }
    attachments.push({ ref: a.ref, kind: a.kind, state });
  }
  return { views, attachments };
}
