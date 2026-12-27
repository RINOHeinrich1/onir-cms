import { BUSINESS_VIEW_PLAN_JSON_SCHEMA } from "@/domain/business-views/dsl";
import {
  MAX_BUSINESS_VIEW_PARAMETERS,
  PARAMETER_NAME_PATTERN,
} from "@/domain/business-views/parameter-contract";
import legacy from "@/domain/chatbot-bundle/schema-v1.json";
import {
  MAX_SEARCH_V2_PLANNER_MAX_TOKENS,
  MAX_SEARCH_V2_PLANNER_TIMEOUT_MS,
  MIN_SEARCH_V2_PLANNER_MAX_TOKENS,
  MIN_SEARCH_V2_PLANNER_TIMEOUT_MS,
} from "@/domain/fiche-retrieval";

/** Compose only trusted, versioned schemas. Neither schema is modified.
 * The fingerprint test forces review if a shared definition changes. */
const ref = (name: string) => ({ $ref: `#/$defs/${name}` });
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const list = (items: unknown, maxItems = 2000, uniqueItems = false) => ({
  type: "array",
  items,
  maxItems,
  uniqueItems,
});
const enumeration = (...values: (string | null)[]) => ({ enum: values });
const bool = { type: "boolean" };
const text = { type: "string", minLength: 1, maxLength: 4000 };
const integer = (minimum: number, maximum: number) => ({ type: "integer", minimum, maximum });
const reference = ref("reference");
const refs = list(reference, 2000, true);
const unknownLegacy = object({ kind: { const: "legacy_unknown" } });
const hash = { type: "string", pattern: "^sha256:[0-9a-f]{64}$" };
const valueMap = object({});
const parameterName = { type: "string", pattern: PARAMETER_NAME_PATTERN.source };
const scalar = { type: ["string", "number", "boolean", "null"] };
const runtimeValues = {
  ...valueMap,
  propertyNames: parameterName,
  additionalProperties: { oneOf: [scalar, list({ type: "string" }, 50)] },
};
const selection = object({ mode: enumeration("all", "selected"), refs });
const modelSelection = object({
  enabled: bool,
  mode: enumeration("all", "selected"),
  recordRefs: refs,
});
const legacySources = object({
  kind: { const: "explicit" },
  flags: object({ connaissances: bool, phototheque: bool, lien: bool }),
  fiches: object({
    enabled: bool,
    modelRefs: refs,
    statusMode: enumeration("hidden_fixed", "internal_filter", "all"),
    fixedStatusKeys: list(ref("safeKey"), 2000, true),
    sortMode: enumeration("fair_rotation", "created_at", "relevance"),
    label: text,
    usageHint: { type: "string", maxLength: 400 },
    matchMode: enumeration("strict", "normalized", "fuzzy"),
  }),
  connaissances: object({ enabled: bool, selection, maxEntries: integer(1, 40) }),
  medias: object({
    enabled: bool,
    types: { ...list(enumeration("photo", "lien"), 2, true), minItems: 1 },
    selection,
    access: enumeration("on_demand", "illustration"),
    maxResults: integer(1, 5),
  }),
  modelSources: {
    oneOf: [
      { type: "null" },
      object({ connaissances: modelSelection, photos: modelSelection, liens: modelSelection }),
    ],
  },
});
const registration = object({
  kind: { const: "explicit" },
  approvalRequired: bool,
  twoFactorRequired: bool,
  profileModelRef: { oneOf: [reference, { type: "null" }] },
});
const field = legacy.$defs.field;
const fieldDefaultPolicy = {
  oneOf: [
    object({
      kind: { const: "literal" },
      value: { oneOf: [{ type: ["string", "number", "boolean"] }, list({ type: "string" })] },
    }),
    ...["now", "today", "uuid", "autoIncrement"].map((kind) => object({ kind: { const: kind } })),
  ],
};
const model = legacy.$defs.model;
const version = legacy.$defs.modelVersion;
const project = legacy.$defs.chatbot;
const dependencies = legacy.$defs.dependencies;
const dsl = BUSINESS_VIEW_PLAN_JSON_SCHEMA;
const plan = dsl.oneOf[0];
const localBinding = object({
  surface: enumeration("page", "widget"),
  templateRef: reference,
  contractKey: ref("safeKey"),
  mode: { const: "business_view" },
  attachmentRef: reference,
});
// A declared view uses exactly the native DSL, with model:<key> references,
// never a local relation ID or SQL. Full catalog validation belongs to resolution.
const view = object({
  ref: reference,
  title: text,
  question: text,
  scope: { ...list(object({ modelRef: reference, modelVersionRef: reference }), 100), minItems: 1 },
  parameterContractVersion: integer(1, Number.MAX_SAFE_INTEGER),
  plan: ref("projectViewPlan"),
  visualization: {
    oneOf: [
      { type: "null" },
      object(
        {
          version: { enum: [1, 2] },
          kind: enumeration(
            "table",
            "metric",
            "bar",
            "line",
            "pie",
            "donut",
            "scatter",
            "histogram",
            "gauge",
            "area",
            "stacked_area",
            "heatmap",
            "treemap",
            "pivot",
            "bullet",
          ),
          title: { type: "string" },
          x: ref("safeKey"),
          y: ref("safeKey"),
          value: ref("safeKey"),
          sort: enumeration("asc", "desc"),
          unit: { type: "string" },
          format: enumeration("number", "integer", "percent", "currency"),
          source: enumeration("ai", "user", "table"),
          series: { oneOf: [ref("safeKey"), { type: "null" }] },
          stack: enumeration("grouped", "stacked"),
          orientation: enumeration("vertical", "horizontal"),
          binCount: { type: "integer" },
          target: { type: "number" },
          sparkline: ref("safeKey"),
          pivot: object({
            rows: list(ref("safeKey"), 100, true),
            columns: list(ref("safeKey"), 100, true),
            value: ref("safeKey"),
            aggregate: enumeration("sum", "avg", "count", "min", "max"),
          }),
        },
        ["version", "kind"],
      ),
    ],
  },
});
const localAttachment = object({
  ref: reference,
  kind: { const: "declared" },
  viewRef: reference,
  enabled: bool,
  surfaces: { ...list(enumeration("page", "widget", "chat"), 3, true), minItems: 1 },
  parameterBindings: list(
    object({
      parameter: parameterName,
      source: enumeration("system", "actor", "runtime", "template", "assistant"),
    }),
    20,
  ),
  runtimeDefaults: runtimeValues,
  exposedColumns: { ...list(ref("safeKey"), 100, true), minItems: 1 },
  cacheTtlSeconds: integer(0, 3600),
});
const externalAttachment = object({
  ref: reference,
  kind: { const: "external" },
  contractVersion: integer(1, Number.MAX_SAFE_INTEGER),
  contractHash: hash,
  semanticHash: hash,
  policyHash: hash,
});
export const PROJECT_BUNDLE_SCHEMA_V1 = {
  $schema: legacy.$schema,
  $id: "https://onir-cms.local/project-bundle/v1",
  title: "ONIR Project Bundle v1",
  ...object({
    format: { const: "onir.project-bundle" },
    formatVersion: { const: 1 },
    spec: ref("projectSpec"),
  }),
  $defs: {
    ...legacy.$defs,
    // These names are disjoint from the historical bundle definitions.
    ...dsl.$defs,
    parameterItem: {
      ...dsl.$defs.parameterItem,
      properties: {
        ...dsl.$defs.parameterItem.properties,
        name: parameterName,
        mapping: {
          type: "object",
          propertyNames: { type: "string", maxLength: 2000 },
          additionalProperties: object(
            { target: ref("safeKey"), direction: enumeration("asc", "desc") },
            ["target"],
          ),
        },
      },
    },
    planBody: {
      ...dsl.$defs.planBody,
      properties: {
        ...dsl.$defs.planBody.properties,
        parameters: list(ref("parameterItem"), MAX_BUSINESS_VIEW_PARAMETERS),
      },
    },
    projectViewPlan: {
      ...plan,
      properties: {
        ...plan?.properties,
        testVariables: runtimeValues,
        runtimeDefaults: runtimeValues,
      },
    },
    field: {
      ...field,
      properties: {
        ...field.properties,
        defaultPolicy: fieldDefaultPolicy,
        applyOn: enumeration("create", "create_and_update"),
        autoUpdate: bool,
      },
    },
    retrieval: {
      ...legacy.$defs.retrieval,
      properties: {
        ...legacy.$defs.retrieval.properties,
        plannerMaxTokens: integer(
          MIN_SEARCH_V2_PLANNER_MAX_TOKENS,
          MAX_SEARCH_V2_PLANNER_MAX_TOKENS,
        ),
        plannerTimeoutMs: integer(
          MIN_SEARCH_V2_PLANNER_TIMEOUT_MS,
          MAX_SEARCH_V2_PLANNER_TIMEOUT_MS,
        ),
      },
    },
    versionDefinition: {
      ...legacy.$defs.versionDefinition,
      properties: { ...legacy.$defs.versionDefinition.properties, retrieval: ref("retrieval") },
    },
    model: {
      ...model,
      properties: {
        ...model.properties,
        ownershipPolicy: enumeration("shared", "owner", "legacy_unknown"),
      },
      required: [...model.required, "ownershipPolicy"],
    },
    modelVersion: {
      ...version,
      properties: {
        ...version.properties,
        retrievalState: enumeration("declared", "legacy_unknown"),
      },
      required: [...version.required, "retrievalState"],
    },
    binding: { oneOf: [...legacy.$defs.binding.oneOf, localBinding] },
    project: {
      ...project,
      properties: {
        ...project.properties,
        orientation: enumeration("assistant", "website", "business-monitoring", null),
        registration: { oneOf: [registration, unknownLegacy] },
        legacySources: { oneOf: [legacySources, unknownLegacy] },
      },
      required: [...project.required, "orientation", "registration", "legacySources"],
    },
    dependencies: {
      ...dependencies,
      properties: {
        ...dependencies.properties,
        sourceResources: list(
          object({ ref: reference, kind: enumeration("connaissance", "media") }),
        ),
      },
      required: [...dependencies.required, "sourceResources"],
    },
    projectSpec: object(
      {
        specVersion: { const: 1 },
        metadata: legacy.properties.metadata,
        project: ref("project"),
        dependencies: ref("dependencies"),
        records: legacy.properties.records,
        bindings: legacy.properties.bindings,
        webhooks: legacy.properties.webhooks,
        exportReport: legacy.properties.exportReport,
        businessViews: list(view, 100),
        attachments: list({ oneOf: [localAttachment, externalAttachment] }, 200),
      },
      [
        "specVersion",
        "metadata",
        "project",
        "dependencies",
        "records",
        "bindings",
        "webhooks",
        "businessViews",
        "attachments",
      ],
    ),
  },
};
