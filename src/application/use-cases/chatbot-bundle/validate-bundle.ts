import {
  parseRetrieval,
  searchV2FieldsValid,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import {
  assertMappingsForDefinition,
  parseWebhookConfig,
} from "@/application/use-cases/webhooks/parse-webhook-config";
import schema from "@/domain/chatbot-bundle/schema-v1.json";
import { listSourceFieldPaths } from "@/domain/conversation-source-fields";
import { isExternalSourceUrl } from "@/domain/conversation-sources";
import { dataFileConstraints, fileUploadConstraintError } from "@/domain/data-file-constraints";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import { parseChatbotConfigForPersistence } from "@/domain/entities/chatbot-config";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import { findFicheStatus } from "@/domain/entities/fiche-status";
import type { ExportedFicheModel } from "@/domain/fiche-model-bundle";
import { validateTemplateDefinition } from "@/domain/template-schema";
import { validateTemplateData } from "@/domain/validate-template-data";
import { missingRequiredMappings } from "@/domain/webhook-trigger-contract";
/** Provisional B01.B limits; no I/O, tenant resolution, or persistence. */
export const BUNDLE_LIMITS = { bytes: 5 * 1024 * 1024, depth: 32, nodes: 100000 } as const;
export type BundleIssue = {
  code: string;
  path: string;
};
/** Trusted composition dependency: must validate this exact Draft 2020-12 schema, including formats.
 * No coercion, defaults, property removal or remote schema loading. The production adapter is B01.B2.
 */
export type BundleSchemaValidator = (document: unknown, contract: typeof schema) => boolean;
export type BundleValidation =
  | {
      ok: true;
      bundle: unknown;
    }
  | {
      ok: false;
      issues: BundleIssue[];
    };
type Obj = Record<string, unknown>;
type Ref = {
  ref: string;
};
type Model = Ref & {
  definition: ExportedFicheModel;
};
type Version = Ref & {
  modelRef: string;
  sourceVersion?: number;
  definition: ExportedFicheModel;
};
type Snapshot = {
  key: string;
  fields: TemplateField[];
  sourceModelRef?: string;
  sourceModelVersionRef?: string;
  subFiches?: Snapshot[];
};
type RecordRef = Ref & {
  modelRef: string;
};
type DataRecord = RecordRef & {
  modelVersionRef?: string;
  definitionSnapshot?: Snapshot & TemplateDefinition;
  data: Obj;
  qualificationStatusKey?: string | null;
};
type Asset = Ref & {
  kind: string;
  mime: string;
  sizeBytes: number;
  customExtension?: string;
  archivePath?: string;
};
type Channel = {
  templateRef: string | null;
  privacyRef: string | null;
  params: Obj;
};
type Source = {
  enabled: boolean;
  mode: "all" | "selected";
  recordRefs?: string[];
  fieldUsage: Obj;
};
type MappingNode = {
  kind: string;
  field?: string;
  modelRef?: string;
  modelVersionRef?: string;
  item?: Record<string, MappingNode>;
};
type Binding = {
  surface: "page" | "widget";
  templateRef: string;
  contractKey: string;
  mode: string;
  modelRef?: string;
  modelVersionRef?: string;
  mapping?: {
    item: Record<string, MappingNode>;
  };
  conditions?: {
    field: string;
  }[];
};
type Hook = Ref &
  Obj & {
    ficheKey: string | null;
    auth: Obj;
    headers: Obj[];
    queryParams: Obj[];
  };
type Bundle = {
  dependencies: {
    templates: (Ref & {
      packageAssetRef?: string;
    })[];
    models: Model[];
    modelVersions: Version[];
    privacyPolicies: Ref[];
    assets: Asset[];
    recordReferences: RecordRef[];
    secrets: Ref[];
  };
  chatbot: {
    channels: Record<"page" | "widget", Channel>;
    config: Obj & {
      fiches: Snapshot[];
      informationSources: {
        dataSources: {
          models: Record<string, Source>;
        };
      };
    };
  };
  records?: DataRecord[];
  bindings?: Binding[];
  webhooks?: Hook[];
};
const pointer = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
function isObject(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
/** Text boundary: bound UTF-8 size and JSON tree before invoking a recursive schema validator. */
export function parseChatbotBundle(
  text: string,
  validateSchema: BundleSchemaValidator,
): BundleValidation {
  const fail = (code: string): BundleValidation => ({ ok: false, issues: [{ code, path: "" }] });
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
  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined) break;
    if (++nodes > BUNDLE_LIMITS.nodes || entry.depth > BUNDLE_LIMITS.depth)
      return fail("bundle_complexity");
    if (typeof entry.value === "number" && !Number.isFinite(entry.value))
      return fail("invalid_number");
    if (isObject(entry.value) || Array.isArray(entry.value)) {
      for (const [key, value] of Object.entries(entry.value)) {
        if (forbidden.has(key)) return fail("unsafe_key");
        stack.push({ value, depth: entry.depth + 1 });
      }
    }
  }
  try {
    if (!validateSchema(raw, schema)) return fail("schema_invalid");
  } catch {
    return fail("schema_validator_failed");
  }
  // The structural validator is a trusted dependency, not a caller-provided flag.
  try {
    const issues = validateReferences(raw as Bundle);
    return issues.length === 0 ? { ok: true, bundle: raw } : { ok: false, issues };
  } catch {
    return fail("bundle_validation_failed");
  }
}
export type PortableAssetUse = { ref: string; path: string };

/** Internal B03.C2 helper: call only with the output of the trusted parser.
 * Collect from the existing typed resource traversal, never from arbitrary text. */
export function collectPortableAssetUses(bundle: unknown): {
  issues: BundleIssue[];
  uses: PortableAssetUse[];
} {
  const uses: PortableAssetUse[] = [];
  const issues = validateReferences(bundle as Bundle, uses);
  return { issues, uses };
}

function validateReferences(bundle: Bundle, uses?: PortableAssetUse[]): BundleIssue[] {
  const issues: BundleIssue[] = [];
  const add = (code: string, path: string) => {
    issues.push({ code, path });
  };
  const d = bundle.dependencies;
  function index<T extends Ref>(items: readonly T[], path: string): Map<string, T> {
    const result = new Map<string, T>();
    items.forEach((entry, i) => {
      if (result.has(entry.ref)) add("duplicate_ref", `${path}/${i}/ref`);
      else result.set(entry.ref, entry);
    });
    return result;
  }
  function resolve<T>(
    map: Map<string, T>,
    ref: string | null | undefined,
    path: string,
  ): T | undefined {
    if (ref === null || ref === undefined) return undefined;
    const found = map.get(ref);
    if (found === undefined) add("missing_ref", path);
    return found;
  }
  const models = index(d.models, "/dependencies/models");
  const versions = index(d.modelVersions, "/dependencies/modelVersions");
  const templates = index(d.templates, "/dependencies/templates");
  const assets = index(d.assets, "/dependencies/assets");
  const privacy = index(d.privacyPolicies, "/dependencies/privacyPolicies");
  const secrets = index(d.secrets, "/dependencies/secrets");
  const records = index(bundle.records ?? [], "/records");
  const external = index(d.recordReferences, "/dependencies/recordReferences");
  index(bundle.webhooks ?? [], "/webhooks");
  for (const [i, r] of d.recordReferences.entries()) {
    if (records.has(r.ref)) add("duplicate_record_ref", `/dependencies/recordReferences/${i}/ref`);
    resolve(models, r.modelRef, `/dependencies/recordReferences/${i}/modelRef`);
  }
  const byKey = new Map<string, Model>();
  for (const [i, model] of d.models.entries()) {
    const path = `/dependencies/models/${i}/definition`;
    if (byKey.has(model.definition.key)) add("duplicate_model_key", `${path}/key`);
    else byKey.set(model.definition.key, model);
    const parsed = validateFicheCollecte(model.definition);
    if (!parsed.ok || parsed.value.key !== model.definition.key) add("model_invalid", path);
    const raw = model.definition.retrieval;
    if (raw !== undefined) {
      const retrieval = parseRetrieval(raw);
      if (retrieval === null && !(raw.mode !== "search_v2" && raw.indexFields.length === 0))
        add("retrieval_invalid", `${path}/retrieval`);
      if (retrieval !== null && !searchV2FieldsValid(retrieval, model.definition.fields))
        add("retrieval_invalid", `${path}/retrieval`);
      const names = raw.indexFields.map((f) => f.name);
      if (
        new Set(names).size !== names.length ||
        names.some((name) => !model.definition.fields.some((f) => f.name === name))
      )
        add("retrieval_fields_invalid", `${path}/retrieval/indexFields`);
    }
  }
  function children(fields: readonly TemplateField[]): string[] {
    return fields
      .filter((f) => f.type === "fiche" || f.type === "tableau_de_fiches")
      .map((f) => f.ficheKey ?? "");
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(model: Model): void {
    if (visited.has(model.ref)) return;
    const path = `/dependencies/models/${d.models.indexOf(model)}/definition/fields`;
    if (visiting.has(model.ref)) {
      add("model_cycle", path);
      return;
    }
    visiting.add(model.ref);
    for (const key of children(model.definition.fields)) {
      const child = byKey.get(key);
      if (child === undefined) add("missing_submodel", path);
      else visit(child);
    }
    visiting.delete(model.ref);
    visited.add(model.ref);
  }
  for (const model of d.models) visit(model);
  // Match the native resolveModelDefinition depth limit. Check every path, not
  // just the first visit of a node in a shared dependency DAG.
  const depthCache = new Map<string, boolean>();
  function exceedsDepth(model: Model, remaining: number): boolean {
    const cacheKey = `${model.ref}:${remaining}`;
    const cached = depthCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const result = children(model.definition.fields).some((key) => {
      const child = byKey.get(key);
      return child !== undefined && (remaining === 0 || exceedsDepth(child, remaining - 1));
    });
    depthCache.set(cacheKey, result);
    return result;
  }
  for (const [i, model] of d.models.entries()) {
    if (exceedsDepth(model, 3)) add("model_depth", `/dependencies/models/${i}/definition/fields`);
  }
  const sourceVersions = new Set<string>();
  for (const [i, v] of d.modelVersions.entries()) {
    const path = `/dependencies/modelVersions/${i}`;
    const m = resolve(models, v.modelRef, `${path}/modelRef`);
    if (m !== undefined && v.definition.key !== m.definition.key)
      add("version_model_mismatch", `${path}/definition/key`);
    if (!validateFicheCollecte(v.definition).ok) add("version_invalid", `${path}/definition`);
    if (children(v.definition.fields).includes(v.definition.key))
      add("model_cycle", `${path}/definition/fields`);
    if (children(v.definition.fields).some((key) => !byKey.has(key)))
      add("missing_submodel", `${path}/definition/fields`);
    if (v.sourceVersion !== undefined) {
      const key = `${v.modelRef}:${v.sourceVersion}`;
      if (sourceVersions.has(key)) add("duplicate_source_version", `${path}/sourceVersion`);
      sourceVersions.add(key);
    }
  }
  function versionFor(
    modelRef: string | undefined,
    versionRef: string | undefined,
    path: string,
  ): Version | undefined {
    const version = resolve(versions, versionRef, path);
    if (version !== undefined && version.modelRef !== modelRef) add("version_model_mismatch", path);
    return version;
  }
  function snapshot(s: Snapshot, path: string, ancestors: string[] = []): void {
    if (ancestors.includes(s.key) || ancestors.length > 3)
      add("snapshot_composition_invalid", path);
    if (!validateTemplateDefinition({ ...s, systemPrompt: "validation" }).ok)
      add("snapshot_invalid", path);
    resolve(models, s.sourceModelRef, `${path}/sourceModelRef`);
    versionFor(s.sourceModelRef, s.sourceModelVersionRef, `${path}/sourceModelVersionRef`);
    const keys = new Set<string>();
    for (const [i, child] of (s.subFiches ?? []).entries()) {
      if (keys.has(child.key)) add("duplicate_snapshot_key", `${path}/subFiches/${i}/key`);
      keys.add(child.key);
      snapshot(child, `${path}/subFiches/${i}`, [...ancestors, s.key]);
    }
    for (const key of children(s.fields))
      if (!keys.has(key)) add("missing_subsnapshot", `${path}/subFiches`);
  }
  // Reconstruct current definitions only for records without a frozen snapshot.
  // A historical root with nested fields requires its own frozen subFiches;
  // resolving them against today's catalog would silently change its semantics.
  const definitionCache = new Map<ExportedFicheModel, TemplateDefinition>();
  function currentDefinition(
    model: ExportedFicheModel,
    ancestors: string[],
  ): TemplateDefinition | undefined {
    if (ancestors.includes(model.key) || ancestors.length > 3) return undefined;
    const cached = definitionCache.get(model);
    if (cached !== undefined) return cached;
    const subFiches: TemplateDefinition[] = [];
    for (const key of new Set(children(model.fields))) {
      const child = byKey.get(key);
      if (child === undefined) return undefined;
      const definition = currentDefinition(child.definition, [...ancestors, model.key]);
      if (definition === undefined) return undefined;
      subFiches.push(definition);
    }
    const definition = { ...model, systemPrompt: "", subFiches };
    definitionCache.set(model, definition);
    return definition;
  }
  // Validation projection only: native file/image validators consume strings.
  // No fabricated ID or URL escapes this function or is persisted.
  function resourceValue(
    value: unknown,
    field: TemplateField,
    definition: TemplateDefinition,
    path: string,
  ): unknown {
    if (isObject(value) && Object.hasOwn(value, "$asset")) {
      if (Object.keys(value).length !== 1 || typeof value.$asset !== "string") {
        add("invalid_asset_marker", path);
        return null;
      }
      const asset = resolve(assets, value.$asset, path);
      if (asset === undefined) return null;
      uses?.push({ ref: asset.ref, path });
      if (asset.kind !== "fiche_resource") add("asset_kind_mismatch", path);
      if (
        fileUploadConstraintError(
          dataFileConstraints(field, definition.key === "photos"),
          asset.mime,
          asset.sizeBytes,
          asset.customExtension,
        ) !== null
      )
        add("asset_constraints_invalid", path);
      return `https://example.invalid/asset/${encodeURIComponent(asset.ref)}`;
    }
    if (typeof value !== "string" || !isExternalSourceUrl(value)) {
      add("nonportable_resource", path);
      return null;
    }
    const url = new URL(value);
    // Known local resource routes and common presigned-object parameters are
    // never portable data. B02/B03 must additionally check deployment-specific URLs.
    if (
      /^\/api\/(?:fiches\/(?:photo|resource)|chat\/source-resource|template-param-assets)(?:\/|$)/.test(
        url.pathname,
      ) ||
      [...url.searchParams.keys()].some((key) =>
        /^(?:x-amz-signature|x-goog-signature|awsaccesskeyid)$/i.test(key),
      )
    ) {
      add("nonportable_resource", path);
      return null;
    }
    return value;
  }
  function projectRecord(definition: TemplateDefinition, data: Obj, path: string): Obj {
    const projected: Obj = {};
    for (const [key, value] of Object.entries(data)) {
      const p = `${path}/${pointer(key)}`;
      const field = definition.fields.find((f) => f.name === key);
      if (field === undefined) {
        add("unknown_record_field", p);
        continue;
      }
      if (value === null) {
        projected[key] = value;
        continue;
      }
      if (field.type === "fiche" || field.type === "tableau_de_fiches") {
        const child = definition.subFiches?.find((f) => f.key === field.ficheKey);
        if (child === undefined) {
          add("missing_subsnapshot", p);
          continue;
        }
        if (field.type === "fiche" && isObject(value))
          projected[key] = projectRecord(child, value, p);
        else if (field.type === "tableau_de_fiches" && Array.isArray(value)) {
          projected[key] = value.map((row, i) => {
            if (isObject(row)) return projectRecord(child, row, `${p}/${i}`);
            add("record_value_invalid", `${p}/${i}`);
            return row;
          });
        } else add("record_value_invalid", p);
      } else if (field.type === "file" || field.type === "image") {
        // An empty string retains native optional-field semantics.
        if (typeof value === "string" && value.trim() === "") projected[key] = value;
        else if (field.type === "file" && Array.isArray(value)) {
          if (value.length > dataFileConstraints(field, definition.key === "photos").maxFiles)
            add("asset_constraints_invalid", p);
          projected[key] = value.map((entry, i) =>
            resourceValue(entry, field, definition, `${p}/${i}`),
          );
        } else projected[key] = resourceValue(value, field, definition, p);
      } else {
        // The native normalizer may silently drop malformed multi values.
        if (
          field.type === "multi" &&
          typeof value !== "string" &&
          (!Array.isArray(value) || value.some((entry) => typeof entry !== "string"))
        )
          add("record_value_invalid", p);
        projected[key] = value;
      }
    }
    return projected;
  }
  for (const [i, r] of (bundle.records ?? []).entries()) {
    const path = `/records/${i}`;
    const model = resolve(models, r.modelRef, `${path}/modelRef`);
    const version = versionFor(r.modelRef, r.modelVersionRef, `${path}/modelVersionRef`);
    let definition: TemplateDefinition | undefined;
    if (r.definitionSnapshot !== undefined) {
      snapshot(r.definitionSnapshot, `${path}/definitionSnapshot`);
      // Manually provisioned native records may have an empty systemPrompt.
      // Snapshot shape was validated above with a validation-only prompt.
      definition = r.definitionSnapshot;
      if (
        r.definitionSnapshot.sourceModelRef !== undefined &&
        r.definitionSnapshot.sourceModelRef !== r.modelRef
      )
        add("snapshot_model_mismatch", `${path}/definitionSnapshot/sourceModelRef`);
      if (
        r.modelVersionRef !== undefined &&
        r.definitionSnapshot.sourceModelVersionRef !== undefined &&
        r.modelVersionRef !== r.definitionSnapshot.sourceModelVersionRef
      )
        add("snapshot_version_mismatch", `${path}/definitionSnapshot/sourceModelVersionRef`);
    } else if (version !== undefined && children(version.definition.fields).length > 0) {
      add("historical_subsnapshot_required", `${path}/definitionSnapshot`);
    } else {
      const source = version?.definition ?? model?.definition;
      if (source !== undefined) definition = currentDefinition(source, []);
      if (source !== undefined && definition === undefined) add("record_definition_invalid", path);
    }
    if (definition !== undefined) {
      const projected = projectRecord(definition, r.data, `${path}/data`);
      if (!validateTemplateData(definition, projected, {}, true).ok)
        add("record_data_invalid", `${path}/data`);
      if (r.qualificationStatusKey != null) {
        const status = findFicheStatus(definition.statuses, r.qualificationStatusKey);
        if (status === null) add("record_status_invalid", `${path}/qualificationStatusKey`);
        // An archived qualification cannot be newly assigned through the native use case.
        else if (status.archivedAt != null)
          add("record_status_archived", `${path}/qualificationStatusKey`);
      }
    }
  }
  const archivePaths = new Set<string>();
  for (const [i, asset] of d.assets.entries()) {
    const path = `/dependencies/assets/${i}`;
    if (!Number.isSafeInteger(asset.sizeBytes)) add("asset_size_invalid", `${path}/sizeBytes`);
    if (asset.archivePath !== undefined) {
      const parts = asset.archivePath.split("/");
      if (
        parts.some(
          (part) =>
            part === "." ||
            part === ".." ||
            part.includes(":") ||
            [...part].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
        ) ||
        parts[0] !== (asset.kind === "template_package" ? "templates" : "assets")
      )
        add("asset_path_invalid", `${path}/archivePath`);
      if (archivePaths.has(asset.archivePath)) add("duplicate_asset_path", `${path}/archivePath`);
      archivePaths.add(asset.archivePath);
    }
  }
  function assetRef(ref: string | undefined, kind: string, path: string): void {
    const asset = resolve(assets, ref, path);
    if (asset !== undefined) {
      uses?.push({ ref: asset.ref, path });
      if (asset.kind !== kind) add("asset_kind_mismatch", path);
    }
  }
  for (const [i, template] of d.templates.entries())
    assetRef(
      template.packageAssetRef,
      "template_package",
      `/dependencies/templates/${i}/packageAssetRef`,
    );
  // Exact typed positions are checked against the pinned template manifest in B03.
  // Here, validate portable markers even when the template is not installed yet.
  function paramAssets(value: unknown, path: string): void {
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        paramAssets(item, `${path}/${i}`);
      });
    } else if (isObject(value)) {
      if (Object.hasOwn(value, "$asset")) {
        if (Object.keys(value).length !== 1 || typeof value.$asset !== "string") {
          add("invalid_asset_marker", path);
          return;
        }
        const asset = resolve(assets, value.$asset, path);
        if (asset !== undefined) uses?.push({ ref: asset.ref, path });
        if (
          asset !== undefined &&
          (asset.kind !== "template_param" ||
            !["image/png", "image/jpeg", "image/webp"].includes(asset.mime) ||
            asset.sizeBytes > 2 * 1024 * 1024)
        )
          add("asset_constraints_invalid", path);
        return;
      }
      for (const [key, item] of Object.entries(value)) paramAssets(item, `${path}/${pointer(key)}`);
    } else if (
      typeof value === "string" &&
      (/\/api\/(?:template-param-assets|template-assets|template-frame|fiches\/(?:photo|resource)|chat\/(?:source-resource|attachments))(?:\/|\?|$)/i.test(
        value,
      ) ||
        /[?&](?:x-amz-signature|x-goog-signature|awsaccesskeyid)=/i.test(value))
    ) {
      add("internal_resource_reference", path);
    }
  }
  for (const [surface, channel] of Object.entries(bundle.chatbot.channels)) {
    resolve(templates, channel.templateRef, `/chatbot/channels/${surface}/templateRef`);
    resolve(privacy, channel.privacyRef, `/chatbot/channels/${surface}/privacyRef`);
    if (Object.hasOwn(channel.params, "$asset"))
      add("invalid_asset_marker", `/chatbot/channels/${surface}/params`);
    else
      for (const [key, value] of Object.entries(channel.params))
        paramAssets(value, `/chatbot/channels/${surface}/params/${pointer(key)}`);
  }
  const config = bundle.chatbot.config;
  for (const [i, s] of config.fiches.entries()) snapshot(s, `/chatbot/config/fiches/${i}`);
  const nativeSources: Record<string, unknown> = Object.create(null);
  for (const [ref, source] of Object.entries(config.informationSources.dataSources.models)) {
    const path = `/chatbot/config/informationSources/dataSources/models/${pointer(ref)}`;
    const model = resolve(models, ref, path);
    if (source.mode === "all" && (source.recordRefs?.length ?? 0) > 0)
      add("unexpected_record_selection", `${path}/recordRefs`);
    for (const [i, recordRef] of (source.recordRefs ?? []).entries()) {
      const entry = records.get(recordRef) ?? external.get(recordRef);
      if (entry === undefined) add("missing_record_ref", `${path}/recordRefs/${i}`);
      else if (entry.modelRef !== ref) add("record_model_mismatch", `${path}/recordRefs/${i}`);
    }
    if (model !== undefined) {
      const paths = new Set(
        listSourceFieldPaths(
          model.definition,
          d.models.map((m) => m.definition),
        ).map((f) => f.path),
      );
      for (const field of Object.keys(source.fieldUsage))
        if (!paths.has(field)) add("unknown_field_usage", `${path}/fieldUsage/${pointer(field)}`);
      nativeSources[model.definition.key] = {
        enabled: source.enabled,
        mode: source.mode,
        ficheIds: source.recordRefs ?? [],
        fieldUsage: source.fieldUsage,
      };
    }
  }
  // Validation only: never return or persist this projection with portable record IDs.
  const native = parseChatbotConfigForPersistence({
    ...config,
    informationSources: { dataSources: { models: nativeSources } },
  });
  if (!native.ok) add("chatbot_config_invalid", "/chatbot/config");
  const bindingKeys = new Set<string>();
  function mapping(
    nodes: Record<string, MappingNode>,
    fields: readonly TemplateField[],
    path: string,
  ): void {
    for (const [key, node] of Object.entries(nodes)) {
      const p = `${path}/${pointer(key)}`;
      if (node.kind === "constant" || node.kind === "meta") continue;
      const field = fields.find((f) => f.name === node.field);
      if (field === undefined) add("unknown_mapping_field", `${p}/field`);
      if (node.kind === "object" || node.kind === "array") {
        const m = resolve(models, node.modelRef, `${p}/modelRef`);
        const v = versionFor(node.modelRef, node.modelVersionRef, `${p}/modelVersionRef`);
        if (
          field !== undefined &&
          (field.type !== (node.kind === "object" ? "fiche" : "tableau_de_fiches") ||
            (m !== undefined && field.ficheKey !== m.definition.key))
        )
          add("mapping_model_mismatch", p);
        if (v !== undefined && node.item !== undefined)
          mapping(node.item, v.definition.fields, `${p}/item`);
      }
    }
  }
  for (const [i, b] of (bundle.bindings ?? []).entries()) {
    const path = `/bindings/${i}`;
    const key = JSON.stringify([b.surface, b.templateRef, b.contractKey]);
    if (bindingKeys.has(key)) add("duplicate_binding", path);
    bindingKeys.add(key);
    resolve(templates, b.templateRef, `${path}/templateRef`);
    if (bundle.chatbot.channels[b.surface].templateRef !== b.templateRef)
      add("binding_channel_mismatch", `${path}/templateRef`);
    if (b.mode === "fiche_model") {
      resolve(models, b.modelRef, `${path}/modelRef`);
      const v = versionFor(b.modelRef, b.modelVersionRef, `${path}/modelVersionRef`);
      if (v !== undefined && b.mapping !== undefined)
        mapping(b.mapping.item, v.definition.fields, `${path}/mapping/item`);
      for (const [j, condition] of (b.conditions ?? []).entries()) {
        if (v !== undefined && !v.definition.fields.some((f) => f.name === condition.field))
          add("unknown_condition_field", `${path}/conditions/${j}/field`);
      }
    }
  }
  // Webhook parser requires native secrets. Use ephemeral non-secret placeholders solely
  // for shape/rules checks; B03 must resolve real values and re-run native checks.
  function nativeSecrets(obj: Obj, keys: readonly string[], path: string): Obj {
    const out = { ...obj };
    for (const key of keys) {
      const ref = obj[`${key}Ref`];
      if (typeof ref !== "string") continue;
      resolve(secrets, ref, `${path}/${key}Ref`);
      out[key] =
        key === "url" || key === "tokenUrl"
          ? "https://example.invalid/"
          : "bundle-validation-placeholder";
      delete out[`${key}Ref`];
    }
    return out;
  }
  for (const [i, h] of (bundle.webhooks ?? []).entries()) {
    const path = `/webhooks/${i}`;
    const s =
      h.ficheKey === null ? config.fiches[0] : config.fiches.find((f) => f.key === h.ficheKey);
    if (s === undefined) add("webhook_fiche_missing", `${path}/ficheKey`);
    const auth = nativeSecrets(
      h.auth,
      ["token", "username", "password", "key", "secret", "tokenUrl", "clientId", "clientSecret"],
      `${path}/auth`,
    );
    const entries = (items: Obj[], key: string) =>
      items.map((item, j) => {
        if (item.secret !== true) return item;
        if (typeof item.secretRef === "string")
          resolve(secrets, item.secretRef, `${path}/${key}/${j}/secretRef`);
        return { name: item.name, secret: true, value: "bundle-validation-placeholder" };
      });
    try {
      const parsed = parseWebhookConfig({
        ...nativeSecrets(h, ["url", "bodyTemplate"], path),
        chatLinkId: "bundle-validation-only",
        enabled: false,
        auth,
        headers: entries(h.headers, "headers"),
        queryParams: entries(h.queryParams, "queryParams"),
      });
      for (const [j, mapping] of parsed.fieldMappings.entries()) {
        if (mapping.target.split(".").some((part) => forbidden.has(part)))
          add("unsafe_mapping_target", `${path}/fieldMappings/${j}/target`);
      }
      if (s !== undefined) {
        const definition = {
          ...s,
          label: s.key,
          description: "",
          systemPrompt: "",
          renderTemplate: "",
          fields: s.fields,
        } as TemplateDefinition;
        assertMappingsForDefinition(parsed.fieldMappings, definition);
        for (const [j, trigger] of parsed.triggers.entries()) {
          const names = [
            ...(trigger.fieldKey === null ? [] : [trigger.fieldKey]),
            ...(trigger.fieldKeys ?? []),
          ];
          if (names.some((name) => !definition.fields.some((f) => f.name === name)))
            add("webhook_trigger_field_missing", `${path}/triggers/${j}`);
        }
        if (missingRequiredMappings(parsed.triggers, parsed.fieldMappings, definition).length > 0)
          add("webhook_mapping_not_guaranteed", `${path}/fieldMappings`);
      }
    } catch {
      add("webhook_invalid", path);
    }
  }
  return issues;
}
