import { createHash } from "node:crypto";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { publicDiagnosticPathForSchema } from "@/application/use-cases/chatbot-bundle/preview-diagnostic-path";
import {
  BUNDLE_LIMITS,
  collectPortableAssetUses,
  type PortableAssetUse,
} from "@/application/use-cases/chatbot-bundle/validate-bundle";
import {
  parseRetrieval,
  searchV2FieldsValid,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import {
  canonicalJson,
  reservedParameterKind,
  reservedParameterSourcesError,
} from "@/domain/business-views/parameter-contract";
import {
  businessViewOutputColumns,
  validateAttachmentConfiguration,
  validateAttachmentRuntimeDefaults,
} from "@/domain/business-views/runtime-attachment";
import { validateBusinessViewParameterValue } from "@/domain/business-views/validation";
import { registeredBundleV1Issues } from "@/domain/chatbot-bundle/registered-v1";
import type { TemplateField } from "@/domain/entities/chat-template";
import type {
  ProjectBundle,
  ProjectDiagnostic,
  ProjectResolutionDiagnostic,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";
import { PROJECT_BUNDLE_SCHEMA_V1 } from "@/domain/project-bundle/schema-v1";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";

type Obj = Record<string, unknown>;
export type ProjectContractValidation =
  | { ok: false; issues: readonly ProjectDiagnostic[] }
  | {
      ok: true;
      status: "requires_resolution";
      bundle: ProjectBundle;
      specHash: string;
      diagnostics: readonly ProjectResolutionDiagnostic[];
      /** Internal typed positions, not returned directly in API diagnostics. */
      assetUses: readonly PortableAssetUse[];
    };

const ajv = new Ajv2020({
  strict: true,
  strictTypes: false,
  strictRequired: false,
  allErrors: false,
  ownProperties: true,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  validateFormats: true,
});
addFormats(ajv, { mode: "full", formats: ["date-time"] });
let compiled: ReturnType<typeof ajv.compile> | undefined;
const fail = (code: string, path = ""): ProjectContractValidation => ({
  ok: false,
  issues: [{ code, path }],
});
const object = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
const hashKeys = ["contractVersion", "contractHash", "semanticHash", "policyHash"] as const;

/** Untrusted text boundary. Same byte/tree limits as V1; no I/O. */
export function parseProjectBundle(text: string): ProjectContractValidation {
  if (
    text.length > BUNDLE_LIMITS.bytes ||
    new TextEncoder().encode(text).length > BUNDLE_LIMITS.bytes
  )
    return fail("bundle_too_large");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail("invalid_json");
  }
  const stack = [{ value: raw, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const next = stack.pop();
    if (!next) break;
    if (++nodes > BUNDLE_LIMITS.nodes || next.depth > BUNDLE_LIMITS.depth)
      return fail("bundle_complexity");
    if (typeof next.value === "number" && !Number.isFinite(next.value))
      return fail("invalid_number");
    if (object(next.value) || Array.isArray(next.value)) {
      for (const [key, value] of Object.entries(next.value)) {
        if (forbidden.has(key)) return fail("unsafe_key");
        stack.push({ value, depth: next.depth + 1 });
      }
      Object.freeze(next.value);
    }
  }
  try {
    compiled ??= ajv.compile(PROJECT_BUNDLE_SCHEMA_V1);
    if (!compiled(raw))
      return fail(
        "schema_invalid",
        publicDiagnosticPathForSchema(
          compiled.errors?.[0]?.instancePath ?? "",
          PROJECT_BUNDLE_SCHEMA_V1,
        ),
      );
    // The only assertion is immediately after validation of the pinned schema.
    const bundle = raw as ProjectBundle;
    const { issues, diagnostics, assetUses } = validateGraph(bundle.spec);
    if (issues.length) return { ok: false, issues };
    return {
      ok: true,
      status: "requires_resolution",
      bundle,
      specHash: `sha256:${createHash("sha256").update(canonicalJson(bundle.spec)).digest("hex")}`,
      diagnostics,
      assetUses,
    };
  } catch {
    return fail("project_contract_validation_failed");
  }
}

function validateGraph(spec: ProjectSpec) {
  const issues: ProjectDiagnostic[] = [];
  const diagnostics: ProjectResolutionDiagnostic[] = [
    { code: "authorization_and_resolution_required", path: "/spec", kind: "resolution_required" },
  ];
  const add = (code: string, path: string) => issues.push({ code, path });
  const pending = (
    code: string,
    path: string,
    kind: ProjectResolutionDiagnostic["kind"] = "resolution_required",
  ) => diagnostics.push({ code, path, kind });
  const { project, dependencies: d } = spec;
  // Shared structural/semantic checks: V1 validator sees the common graph.
  // Local and external view bindings use the new attachment checks below.
  // The unbound projection is validation-only; never materialized or returned.
  const legacyChecks = collectPortableAssetUses({
    ...spec,
    chatbot: project,
    bindings: spec.bindings.map((b) =>
      b.mode === "business_view"
        ? {
            surface: b.surface,
            templateRef: b.templateRef,
            contractKey: b.contractKey,
            mode: "unbound",
          }
        : b,
    ),
  });
  for (const issue of legacyChecks.issues) {
    add(
      issue.code,
      publicDiagnosticPathForSchema(
        `/spec${issue.path.replace(/^\/chatbot(?=\/|$)/, "/project")}`,
        PROJECT_BUNDLE_SCHEMA_V1,
      ),
    );
  }
  function index<T extends { ref: string }>(items: readonly T[], path: string) {
    const map = new Map<string, T>();
    items.forEach((item, i) => {
      if (map.has(item.ref)) add("duplicate_ref", `${path}/${i}/ref`);
      else map.set(item.ref, item);
    });
    return map;
  }
  const models = new Map(d.models.map((m) => [m.ref, m]));
  const versions = new Map(d.modelVersions.map((v) => [v.ref, v]));
  const records = new Map([...spec.records, ...d.recordReferences].map((r) => [r.ref, r]));
  const resources = index(d.sourceResources, "/spec/dependencies/sourceResources");
  const views = index(spec.businessViews, "/spec/businessViews");
  const attachments = index(spec.attachments, "/spec/attachments");
  const registration = project.registration;
  const hasRegistered = Object.values(project.channels).some(
    (c) => c.identificationMode === "registered",
  );
  if (registration.kind === "legacy_unknown") {
    if (hasRegistered) add("registered_policy_required", "/spec/project/registration");
    else pending("legacy_registration_unknown", "/spec/project/registration", "blocking");
  } else {
    if (
      project.channels.page.identificationMode === "registered" &&
      registration.profileModelRef === null
    )
      add("registered_profile_required", "/spec/project/registration/profileModelRef");
    if (registration.profileModelRef !== null) {
      const model = models.get(registration.profileModelRef);
      if (model?.ownershipPolicy !== "shared")
        add("profile_requires_shared_model", "/spec/project/registration/profileModelRef");
    }
  }
  if (project.type === "specifique")
    pending("local_app_user_binding_required", "/spec/project/appUserBinding");
  for (const [i, model] of d.models.entries()) {
    if (model.ownershipPolicy === "legacy_unknown")
      pending("legacy_ownership_unknown", `/spec/dependencies/models/${i}`, "blocking");
  }
  for (const [i, version] of d.modelVersions.entries()) {
    const path = `/spec/dependencies/modelVersions/${i}`;
    if (version.definition.retrieval !== undefined) {
      const raw = version.definition.retrieval as { mode: string; indexFields: { name: string }[] };
      const retrieval = parseRetrieval(raw);
      const fields = version.definition.fields as TemplateField[];
      const names = raw.indexFields.map((f) => f.name);
      if (
        (!retrieval && !(raw.mode !== "search_v2" && raw.indexFields.length === 0)) ||
        (retrieval && !searchV2FieldsValid(retrieval, fields)) ||
        new Set(names).size !== names.length ||
        names.some((name) => !fields.some((f) => f.name === name))
      ) {
        add("retrieval_invalid", `${path}/definition/retrieval`);
      }
    }
    if (version.retrievalState === "legacy_unknown") {
      if (Object.hasOwn(version.definition, "retrieval")) add("legacy_retrieval_conflict", path);
      pending("legacy_version_retrieval_unknown", path, "blocking");
    }
  }
  for (const [i, record] of spec.records.entries()) {
    if (models.get(record.modelRef)?.ownershipPolicy === "owner")
      add("owner_records_not_portable", `/spec/records/${i}`);
  }
  const sources = project.legacySources;
  if (sources.kind === "legacy_unknown")
    pending("legacy_sources_unknown", "/spec/project/legacySources", "blocking");
  else {
    for (const [i, ref] of sources.fiches.modelRefs.entries()) {
      if (!models.has(ref)) add("missing_ref", `/spec/project/legacySources/fiches/modelRefs/${i}`);
    }
    for (const kind of ["connaissances", "medias"] as const) {
      const selection = sources[kind].selection;
      const path = `/spec/project/legacySources/${kind}/selection`;
      if (selection.mode === "all" && selection.refs.length)
        add("unexpected_record_selection", path);
      for (const [i, ref] of selection.refs.entries()) {
        if (resources.get(ref)?.kind !== (kind === "connaissances" ? "connaissance" : "media"))
          add("source_resource_mismatch", `${path}/refs/${i}`);
      }
    }
    for (const [kind, selection] of Object.entries(sources.modelSources ?? {})) {
      const path = `/spec/project/legacySources/modelSources/${kind}`;
      if (selection.mode === "all" && selection.recordRefs.length)
        add("unexpected_record_selection", path);
      for (const [i, ref] of selection.recordRefs.entries()) {
        if (!records.has(ref)) add("missing_record_ref", `${path}/recordRefs/${i}`);
      }
    }
  }
  if (d.templates.length)
    pending("template_catalog_resolution_required", "/spec/dependencies/templates");
  if (d.sourceResources.length)
    pending("local_source_targets_required", "/spec/dependencies/sourceResources");
  for (const [i, view] of spec.businessViews.entries()) {
    const path = `/spec/businessViews/${i}`;
    const modelIds = new Set<string>();
    for (const [j, scope] of view.scope.entries()) {
      const m = models.get(scope.modelRef);
      const version = versions.get(scope.modelVersionRef);
      if (!m || !version || version.modelRef !== scope.modelRef)
        add("view_scope_version_mismatch", `${path}/scope/${j}`);
      else {
        const key = `model:${m.definition.key}`;
        if (modelIds.has(key)) add("duplicate_view_scope_model", `${path}/scope/${j}`);
        modelIds.add(key);
      }
    }
    const plan = view.plan.plan;
    if (!modelIds.has(plan.source.modelId))
      add("view_model_outside_scope", `${path}/plan/plan/source/modelId`);
    if (plan.joins?.length) add("nonportable_view_join", `${path}/plan/plan/joins`);
    // Only actual DSL field nodes carry model IDs. Never rewrite a literal.
    const nodes: unknown[] = [plan.select, plan.where, plan.groupBy, plan.metrics, plan.having];
    while (nodes.length) {
      const node = nodes.pop();
      if (Array.isArray(node)) nodes.push(...node);
      else if (object(node)) {
        if (
          node.kind === "field" &&
          node.modelId !== undefined &&
          !modelIds.has(String(node.modelId))
        )
          add("view_model_outside_scope", `${path}/plan`);
        nodes.push(...Object.values(node));
      }
    }
    const parameters = plan.parameters ?? [];
    const names = new Set<string>();
    for (const [j, parameter] of parameters.entries()) {
      if (names.has(parameter.name))
        add("duplicate_view_parameter", `${path}/plan/plan/parameters/${j}`);
      names.add(parameter.name);
      if (reservedParameterSourcesError(parameter))
        add("reserved_parameter_source", `${path}/plan/plan/parameters/${j}`);
    }
    if (validateAttachmentRuntimeDefaults(parameters, view.plan.runtimeDefaults ?? {}).length)
      add("invalid_view_runtime_defaults", `${path}/plan/runtimeDefaults`);
    for (const [name, value] of Object.entries(view.plan.testVariables)) {
      const parameter = parameters.find((p) => p.name === name);
      if (!parameter || !validateBusinessViewParameterValue(parameter, value))
        add("invalid_view_test_variable", `${path}/plan/testVariables`);
      // Test fixtures must not carry a local actor/system identity; the
      // resolver must supply synthetic reserved values for simulation.
      if (reservedParameterKind(name))
        add("reserved_test_variable_not_portable", `${path}/plan/testVariables`);
    }
    pending("view_catalog_validation_required", path);
  }
  for (const [i, attachment] of spec.attachments.entries()) {
    const path = `/spec/attachments/${i}`;
    if (attachment.kind === "external") {
      pending("binding_view_target_required", path);
      continue;
    }
    const view = views.get(attachment.viewRef);
    if (!view) {
      add("missing_ref", `${path}/viewRef`);
      continue;
    }
    const parameters = view.plan.plan.parameters ?? [];
    if (
      new Set(attachment.parameterBindings.map((b) => b.parameter)).size !==
      attachment.parameterBindings.length
    )
      add("duplicate_parameter_binding", `${path}/parameterBindings`);
    if (
      validateAttachmentConfiguration({
        ...attachment,
        definitions: parameters,
        viewColumns: businessViewOutputColumns(view.plan),
      }).length
    )
      add("invalid_attachment_policy", path);
  }
  for (const [i, binding] of spec.bindings.entries()) {
    if (binding.mode !== "business_view") continue;
    const path = `/spec/bindings/${i}`;
    const attachment = binding.attachmentRef ? attachments.get(binding.attachmentRef) : undefined;
    if (!attachment) add("missing_ref", `${path}/attachmentRef`);
    else if (attachment.kind === "external") {
      if (hashKeys.some((key) => binding[key] !== attachment[key]))
        add("external_view_fingerprint_mismatch", path);
    } else {
      if (hashKeys.some((key) => Object.hasOwn(binding, key)))
        add("local_view_fingerprint_not_resolved", path);
      if (!attachment.surfaces.includes(binding.surface)) add("attachment_surface_mismatch", path);
    }
  }
  return { issues, diagnostics, assetUses: legacyChecks.uses };
}

/** V1 adapter, not an import route. Validate V1 first; keep A1 fail-closed.
 * Unknown source policies remain unknown rather than being materialized. */
export function adaptChatbotBundleV1(text: string): ProjectContractValidation {
  const parsed = parseBundle(text);
  if (!parsed.ok) return parsed;
  const b = parsed.bundle as {
    metadata: Obj;
    chatbot: Obj & { channels: Record<"page" | "widget", { identificationMode: string }> };
    dependencies: Obj & { models: Obj[]; modelVersions: Obj[] };
    records?: unknown[];
    bindings?: Obj[];
    webhooks?: unknown[];
    exportReport?: Obj;
  };
  const registered = registeredBundleV1Issues(b.chatbot.channels);
  if (registered.length) return { ok: false, issues: registered };
  const attachments = (b.bindings ?? [])
    .filter((binding) => binding.mode === "business_view")
    .map((binding) => ({
      ref: binding.attachmentRef,
      kind: "external",
      contractVersion: binding.contractVersion,
      contractHash: binding.contractHash,
      semanticHash: binding.semanticHash,
      policyHash: binding.policyHash,
    }));
  return parseProjectBundle(
    JSON.stringify({
      format: "onir.project-bundle",
      formatVersion: 1,
      spec: {
        specVersion: 1,
        metadata: b.metadata,
        project: {
          ...b.chatbot,
          orientation: null,
          registration: { kind: "legacy_unknown" },
          legacySources: { kind: "legacy_unknown" },
        },
        dependencies: {
          ...b.dependencies,
          models: b.dependencies.models.map((model) => ({
            ...model,
            ownershipPolicy: "legacy_unknown",
          })),
          modelVersions: b.dependencies.modelVersions.map((version) => ({
            ...version,
            retrievalState: "legacy_unknown",
          })),
          sourceResources: [],
        },
        records: b.records ?? [],
        bindings: b.bindings ?? [],
        webhooks: b.webhooks ?? [],
        ...(b.exportReport === undefined ? {} : { exportReport: b.exportReport }),
        businessViews: [],
        attachments,
      },
    }),
  );
}
