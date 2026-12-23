import { createHash } from "node:crypto";

export const BUSINESS_VIEW_PARAMETER_CONTRACT_VERSION = 2 as const;
export const MAX_BUSINESS_VIEW_PARAMETERS = 20;
export const MAX_BUSINESS_VIEW_PARAMETER_PAYLOAD_BYTES = 16_384;
export const MAX_BUSINESS_VIEW_PARAMETER_STRING_LENGTH = 2_000;
export const MAX_BUSINESS_VIEW_PARAMETER_MULTI_ITEMS = 50;
export const PARAMETER_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/;

export type ParameterSource = "system" | "actor" | "runtime" | "template" | "assistant";
export type BusinessViewParameterType =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "enum"
  | "multi";

export type BusinessViewParameterOption = Readonly<{
  value: string;
  label: string;
  description?: string;
}>;

export type BusinessViewParameterMapping = Readonly<{
  target: string;
  direction?: "asc" | "desc";
}>;

export type BusinessViewParameterDefinition = Readonly<{
  name: string;
  type: BusinessViewParameterType;
  allowedSources?: readonly ParameterSource[];
  required?: boolean;
  nullable?: boolean;
  label?: string;
  description?: string;
  options?: readonly BusinessViewParameterOption[];
  min?: number;
  max?: number;
  pattern?: string;
  maxItems?: number;
  sensitive?: boolean;
  mapping?: Readonly<Record<string, BusinessViewParameterMapping>>;
}>;

export type ParameterRuntimeDefaults = Readonly<Record<string, unknown>>;

export const DEFAULT_PARAMETER_SOURCES: readonly ParameterSource[] = ["runtime"];
export const RESERVED_SYSTEM_PARAMETER_NAMES = [
  "organizationId",
  "now",
  "today",
  "start_of_month",
  "start_of_year",
] as const;
export const RESERVED_ACTOR_PARAMETER_NAMES = [
  "actorId",
  "appUserId",
  "conversationId",
  "linkId",
] as const;

export type ReservedParameterKind = "system" | "actor";

export function reservedParameterKind(name: string): ReservedParameterKind | undefined {
  if ((RESERVED_SYSTEM_PARAMETER_NAMES as readonly string[]).includes(name)) return "system";
  if ((RESERVED_ACTOR_PARAMETER_NAMES as readonly string[]).includes(name)) return "actor";
  return undefined;
}

/** Sources réellement exploitables : un paramètre réservé ne peut venir que de son autorité serveur. */
export function effectiveParameterSources(
  definition: Pick<BusinessViewParameterDefinition, "name" | "allowedSources">,
): readonly ParameterSource[] {
  const allowed = definition.allowedSources ?? DEFAULT_PARAMETER_SOURCES;
  const reserved = reservedParameterKind(definition.name);
  if (reserved === "system") return allowed.includes("system") ? ["system"] : [];
  if (reserved === "actor") return allowed.includes("actor") ? ["actor"] : [];
  return allowed;
}

export function parameterSourceAllowed(
  definition: Pick<BusinessViewParameterDefinition, "name" | "allowedSources">,
  source: ParameterSource,
): boolean {
  return effectiveParameterSources(definition).includes(source);
}

export function reservedParameterSourcesError(
  definition: Pick<BusinessViewParameterDefinition, "name" | "allowedSources">,
): string | null {
  const reserved = reservedParameterKind(definition.name);
  if (reserved === undefined) return null;
  const allowed = definition.allowedSources ?? DEFAULT_PARAMETER_SOURCES;
  if (allowed.length === 1 && allowed[0] === reserved) return null;
  return `Le paramètre réservé '${definition.name}' doit avoir allowedSources exactement ['${reserved}'].`;
}

export type ParameterCompatibilityStatus = "compatible" | "needs_validation" | "incompatible";

export type ParameterChange = Readonly<{
  status: ParameterCompatibilityStatus;
  code: string;
  parameter?: string;
  detail: string;
}>;

export type ParameterContractDiff = Readonly<{
  status: ParameterCompatibilityStatus;
  changes: readonly ParameterChange[];
}>;

export type ParameterContractHashes = Readonly<{
  contractHash: string;
  semanticHash: string;
}>;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
        .map((key) => [key, canonicalize((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function sha256(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

function completeDefinition(definition: BusinessViewParameterDefinition): unknown {
  return {
    name: definition.name,
    type: definition.type,
    allowedSources: definition.allowedSources ?? DEFAULT_PARAMETER_SOURCES,
    required: definition.required === true,
    nullable: definition.nullable === true,
    label: definition.label ?? null,
    description: definition.description ?? null,
    options: (definition.options ?? []).map((option) => ({
      value: option.value,
      label: option.label,
      ...(option.description === undefined ? {} : { description: option.description }),
    })),
    min: definition.min ?? null,
    max: definition.max ?? null,
    pattern: definition.pattern ?? null,
    maxItems: definition.maxItems ?? null,
    sensitive: definition.sensitive === true,
    mapping: definition.mapping ?? {},
  };
}

function semanticDefinition(definition: BusinessViewParameterDefinition): unknown {
  return {
    name: definition.name,
    type: definition.type,
    allowedSources: [...(definition.allowedSources ?? DEFAULT_PARAMETER_SOURCES)].sort(),
    required: definition.required === true,
    nullable: definition.nullable === true,
    options: [...(definition.options ?? [])].map((option) => option.value).sort(),
    min: definition.min ?? null,
    max: definition.max ?? null,
    pattern: definition.pattern ?? null,
    maxItems: definition.maxItems ?? null,
    sensitive: definition.sensitive === true,
    mapping: definition.mapping ?? {},
  };
}

export function computeParameterContractHashes(
  definitions: readonly BusinessViewParameterDefinition[],
  runtimeDefaults: ParameterRuntimeDefaults = {},
): ParameterContractHashes {
  const contractHash = sha256(
    canonicalJson({
      contractVersion: BUSINESS_VIEW_PARAMETER_CONTRACT_VERSION,
      definitions: definitions.map(completeDefinition),
      runtimeDefaults,
    }),
  );
  const semanticHash = sha256(
    canonicalJson({
      contractVersion: BUSINESS_VIEW_PARAMETER_CONTRACT_VERSION,
      definitions: [...definitions]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(semanticDefinition),
      runtimeDefaults,
    }),
  );
  return { contractHash, semanticHash };
}

function normalizeDefaults(
  defaults: ParameterRuntimeDefaults | undefined,
): ParameterRuntimeDefaults {
  return defaults ?? {};
}

function defaultChanged(
  previous: ParameterRuntimeDefaults,
  next: ParameterRuntimeDefaults,
  name: string,
): boolean {
  return canonicalJson(previous[name]) !== canonicalJson(next[name]);
}

function compareOptions(
  previous: readonly BusinessViewParameterOption[],
  next: readonly BusinessViewParameterOption[],
  name: string,
  changes: ParameterChange[],
): void {
  const previousByValue = new Map(previous.map((option) => [option.value, option]));
  const nextByValue = new Map(next.map((option) => [option.value, option]));
  for (const value of previousByValue.keys()) {
    if (!nextByValue.has(value)) {
      changes.push({
        status: "incompatible",
        code: "OPTION_REMOVED",
        parameter: name,
        detail: value,
      });
    }
  }
  for (const [value, option] of nextByValue) {
    const before = previousByValue.get(value);
    if (before === undefined) {
      changes.push({
        status: "compatible",
        code: "OPTION_ADDED",
        parameter: name,
        detail: value,
      });
      continue;
    }
    if (before.label !== option.label || before.description !== option.description) {
      changes.push({
        status: "compatible",
        code: "OPTION_METADATA_CHANGED",
        parameter: name,
        detail: value,
      });
    }
  }
}

function compareMapping(
  previous: Readonly<Record<string, BusinessViewParameterMapping>> | undefined,
  next: Readonly<Record<string, BusinessViewParameterMapping>> | undefined,
  name: string,
  changes: ParameterChange[],
): void {
  if (canonicalJson(previous ?? {}) === canonicalJson(next ?? {})) return;
  changes.push({ status: "incompatible", code: "MAPPING_CHANGED", parameter: name, detail: name });
}

function compareSources(
  previous: readonly ParameterSource[],
  next: readonly ParameterSource[],
  name: string,
  changes: ParameterChange[],
): void {
  const before = new Set(previous);
  const after = new Set(next);
  for (const source of before) {
    if (!after.has(source)) {
      changes.push({
        status: "incompatible",
        code: "SOURCE_REMOVED",
        parameter: name,
        detail: source,
      });
    }
  }
  for (const source of after) {
    if (!before.has(source)) {
      changes.push({
        status: "needs_validation",
        code: "SOURCE_ADDED",
        parameter: name,
        detail: source,
      });
    }
  }
}

function compareBounds(
  previous: BusinessViewParameterDefinition,
  next: BusinessViewParameterDefinition,
  name: string,
  changes: ParameterChange[],
): void {
  if (previous.min !== undefined || next.min !== undefined) {
    if (next.min !== undefined && (previous.min === undefined || next.min > previous.min)) {
      changes.push({
        status: "incompatible",
        code: "BOUND_TIGHTENED",
        parameter: name,
        detail: "min",
      });
    } else if (next.min !== undefined && (previous.min === undefined || next.min < previous.min)) {
      changes.push({ status: "compatible", code: "BOUND_RELAXED", parameter: name, detail: "min" });
    }
  }
  if (previous.max !== undefined || next.max !== undefined) {
    if (next.max !== undefined && (previous.max === undefined || next.max < previous.max)) {
      changes.push({
        status: "incompatible",
        code: "BOUND_TIGHTENED",
        parameter: name,
        detail: "max",
      });
    } else if (next.max !== undefined && (previous.max === undefined || next.max > previous.max)) {
      changes.push({ status: "compatible", code: "BOUND_RELAXED", parameter: name, detail: "max" });
    }
  }
  if (previous.maxItems !== undefined || next.maxItems !== undefined) {
    if (
      next.maxItems !== undefined &&
      (previous.maxItems === undefined || next.maxItems < previous.maxItems)
    ) {
      changes.push({
        status: "incompatible",
        code: "BOUND_TIGHTENED",
        parameter: name,
        detail: "maxItems",
      });
    } else if (
      next.maxItems !== undefined &&
      (previous.maxItems === undefined || next.maxItems > previous.maxItems)
    ) {
      changes.push({
        status: "compatible",
        code: "BOUND_RELAXED",
        parameter: name,
        detail: "maxItems",
      });
    }
  }
  if (previous.pattern !== next.pattern) {
    changes.push({
      status: "incompatible",
      code: "PATTERN_CHANGED",
      parameter: name,
      detail: name,
    });
  }
}

export function diffParameterContracts(
  previousDefinitions: readonly BusinessViewParameterDefinition[],
  nextDefinitions: readonly BusinessViewParameterDefinition[],
  previousDefaults: ParameterRuntimeDefaults = {},
  nextDefaults: ParameterRuntimeDefaults = {},
): ParameterContractDiff {
  const changes: ParameterChange[] = [];
  const before = new Map(previousDefinitions.map((definition) => [definition.name, definition]));
  const after = new Map(nextDefinitions.map((definition) => [definition.name, definition]));

  for (const [name, definition] of before) {
    const next = after.get(name);
    if (next === undefined) {
      changes.push({
        status: "incompatible",
        code: "PARAMETER_REMOVED",
        parameter: name,
        detail: name,
      });
      continue;
    }
    if (definition.type !== next.type) {
      changes.push({
        status: "incompatible",
        code: "TYPE_CHANGED",
        parameter: name,
        detail: `${definition.type} -> ${next.type}`,
      });
    }
    const previousRequired = definition.required === true;
    const nextRequired = next.required === true;
    if (previousRequired !== nextRequired) {
      changes.push({
        status: nextRequired ? "incompatible" : "needs_validation",
        code: nextRequired ? "REQUIRED_TIGHTENED" : "REQUIRED_RELAXED",
        parameter: name,
        detail: `${previousRequired} -> ${nextRequired}`,
      });
    }
    const previousNullable = definition.nullable === true;
    const nextNullable = next.nullable === true;
    if (previousNullable !== nextNullable) {
      changes.push({
        status: nextNullable ? "needs_validation" : "incompatible",
        code: nextNullable ? "NULLABLE_RELAXED" : "NULLABLE_TIGHTENED",
        parameter: name,
        detail: `${previousNullable} -> ${nextNullable}`,
      });
    }
    compareSources(
      definition.allowedSources ?? DEFAULT_PARAMETER_SOURCES,
      next.allowedSources ?? DEFAULT_PARAMETER_SOURCES,
      name,
      changes,
    );
    compareOptions(definition.options ?? [], next.options ?? [], name, changes);
    compareMapping(definition.mapping, next.mapping, name, changes);
    compareBounds(definition, next, name, changes);
    if ((definition.sensitive === true) !== (next.sensitive === true)) {
      changes.push({
        status: "needs_validation",
        code: "SENSITIVE_CHANGED",
        parameter: name,
        detail: name,
      });
    }
    if (definition.label !== next.label || definition.description !== next.description) {
      changes.push({
        status: "compatible",
        code: "METADATA_CHANGED",
        parameter: name,
        detail: name,
      });
    }
    if (
      defaultChanged(normalizeDefaults(previousDefaults), normalizeDefaults(nextDefaults), name)
    ) {
      const sources = next.allowedSources ?? DEFAULT_PARAMETER_SOURCES;
      const status =
        sources.includes("system") || sources.includes("actor")
          ? "incompatible"
          : "needs_validation";
      changes.push({
        status,
        code: "RUNTIME_DEFAULT_CHANGED",
        parameter: name,
        detail: name,
      });
    }
  }

  for (const [name, definition] of after) {
    if (before.has(name)) continue;
    const sources = definition.allowedSources ?? DEFAULT_PARAMETER_SOURCES;
    const hasDefault = Object.hasOwn(nextDefaults, name);
    const optionalAndSafe =
      definition.required !== true &&
      (definition.nullable === true || hasDefault) &&
      !sources.includes("system") &&
      !sources.includes("actor");
    changes.push({
      status: optionalAndSafe ? "compatible" : "incompatible",
      code: "PARAMETER_ADDED",
      parameter: name,
      detail: name,
    });
  }
  for (const name of Object.keys(previousDefaults)) {
    if (!after.has(name) && !(name in nextDefaults)) {
      changes.push({
        status: "incompatible",
        code: "DEFAULT_FOR_REMOVED_PARAMETER",
        parameter: name,
        detail: name,
      });
    }
  }
  for (const name of Object.keys(nextDefaults)) {
    if (!after.has(name)) {
      changes.push({
        status: "incompatible",
        code: "DEFAULT_UNKNOWN_PARAMETER",
        parameter: name,
        detail: name,
      });
    } else if (!Object.hasOwn(previousDefaults, name) && !before.has(name)) {
      // default added on a new optional parameter is already covered by PARAMETER_ADDED or needs validation
      const definition = after.get(name);
      if (definition !== undefined && definition.required === true) {
        changes.push({
          status: "needs_validation",
          code: "RUNTIME_DEFAULT_ADDED",
          parameter: name,
          detail: name,
        });
      }
    } else if (!before.has(name)) {
      // new parameter with default
    } else if (!Object.hasOwn(previousDefaults, name)) {
      changes.push({
        status: "needs_validation",
        code: "RUNTIME_DEFAULT_ADDED",
        parameter: name,
        detail: name,
      });
    }
  }

  const status: ParameterCompatibilityStatus = changes.some(
    (change) => change.status === "incompatible",
  )
    ? "incompatible"
    : changes.some((change) => change.status === "needs_validation")
      ? "needs_validation"
      : "compatible";
  return { status, changes };
}

export type ParameterContractPublicationPlan = Readonly<{
  changed: boolean;
  version: number;
  status: ParameterCompatibilityStatus;
  contractHash: string;
  semanticHash: string;
}>;

export type ParameterContractPublicationPrevious = Readonly<{
  version: number;
  definitions: readonly BusinessViewParameterDefinition[];
  runtimeDefaults: ParameterRuntimeDefaults;
  contractHash: string;
  semanticHash: string;
}>;

export function planParameterContractPublication(
  previous: ParameterContractPublicationPrevious | null,
  definitions: readonly BusinessViewParameterDefinition[],
  runtimeDefaults: ParameterRuntimeDefaults = {},
): ParameterContractPublicationPlan {
  const hashes = computeParameterContractHashes(definitions, runtimeDefaults);
  if (previous === null) {
    return {
      changed: true,
      version: 1,
      status: "compatible",
      contractHash: hashes.contractHash,
      semanticHash: hashes.semanticHash,
    };
  }
  if (previous.contractHash === hashes.contractHash) {
    return {
      changed: false,
      version: previous.version,
      status: "compatible",
      contractHash: hashes.contractHash,
      semanticHash: hashes.semanticHash,
    };
  }
  const diff = diffParameterContracts(
    previous.definitions,
    definitions,
    previous.runtimeDefaults,
    runtimeDefaults,
  );
  return {
    changed: true,
    version: previous.version + 1,
    status: diff.status,
    contractHash: hashes.contractHash,
    semanticHash: hashes.semanticHash,
  };
}
