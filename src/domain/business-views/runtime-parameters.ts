import {
  type BusinessViewParameterDefinition,
  effectiveParameterSources,
  MAX_BUSINESS_VIEW_PARAMETER_PAYLOAD_BYTES,
  MAX_BUSINESS_VIEW_PARAMETERS,
  type ParameterRuntimeDefaults,
  type ParameterSource,
  parameterSourceAllowed,
  reservedParameterKind,
} from "./parameter-contract";
import { validateBusinessViewParameterValue } from "./validation";

export const RUNTIME_PARAMETER_SOURCES: readonly ParameterSource[] = [
  "system",
  "actor",
  "runtime",
  "template",
  "assistant",
];

export type RuntimeParameterSourceValues = Readonly<{
  system?: Readonly<Record<string, unknown>>;
  actor?: Readonly<Record<string, unknown>>;
  runtime?: Readonly<Record<string, unknown>>;
  template?: Readonly<Record<string, unknown>>;
  assistant?: Readonly<Record<string, unknown>>;
}>;

export type RuntimeParameterResolutionInput = Readonly<{
  definitions: readonly BusinessViewParameterDefinition[];
  runtimeDefaultsView?: ParameterRuntimeDefaults;
  runtimeDefaultsAttachment?: ParameterRuntimeDefaults;
  sources: RuntimeParameterSourceValues;
}>;

export type RuntimeParameterOrigin =
  | ParameterSource
  | "null"
  | "runtimeDefaultView"
  | "runtimeDefaultAttachment";

export type ResolvedRuntimeParameters = Readonly<{
  values: Readonly<Record<string, unknown>>;
  origins: Readonly<Record<string, RuntimeParameterOrigin>>;
  maskedValues: Readonly<Record<string, unknown>>;
}>;

export type RuntimeParameterErrorCode =
  | "SOURCE_NOT_ALLOWED"
  | "UNKNOWN_PARAMETER"
  | "UNKNOWN_PARAMETER_SOURCE"
  | "INVALID_PARAMETER_VALUE"
  | "MISSING_PARAMETER"
  | "INVALID_RUNTIME_DEFAULT"
  | "RUNTIME_DEFAULT_UNKNOWN_PARAMETER"
  | "RUNTIME_DEFAULT_FORBIDDEN_SOURCE"
  | "PARAMETER_BUDGET_EXCEEDED";

export type RuntimeParameterError = Readonly<{
  code: RuntimeParameterErrorCode;
  parameter?: string;
  message: string;
}>;

export type RuntimeParameterResolutionResult =
  | { ok: true; value: ResolvedRuntimeParameters }
  | { ok: false; errors: readonly RuntimeParameterError[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

const REDACTED = "[REDACTED]";

function assertBudget(sources: RuntimeParameterSourceValues): RuntimeParameterError | null {
  let serialized: string;
  try {
    serialized = JSON.stringify(sources) ?? "";
  } catch {
    return { code: "PARAMETER_BUDGET_EXCEEDED", message: "Payload de paramètres invalide." };
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_BUSINESS_VIEW_PARAMETER_PAYLOAD_BYTES) {
    return {
      code: "PARAMETER_BUDGET_EXCEEDED",
      message: `Payload de paramètres trop volumineux (max ${MAX_BUSINESS_VIEW_PARAMETER_PAYLOAD_BYTES} octets).`,
    };
  }
  return null;
}

function validateDefault(
  def: BusinessViewParameterDefinition,
  value: unknown,
  errors: RuntimeParameterError[],
): boolean {
  const sources = def.allowedSources ?? ["runtime"];
  if (
    reservedParameterKind(def.name) !== undefined ||
    sources.includes("system") ||
    sources.includes("actor")
  ) {
    errors.push({
      code: "RUNTIME_DEFAULT_FORBIDDEN_SOURCE",
      parameter: def.name,
      message: "runtimeDefaults interdit pour un paramètre system/actor.",
    });
    return false;
  }
  if (!validateBusinessViewParameterValue(def, value)) {
    errors.push({
      code: "INVALID_RUNTIME_DEFAULT",
      parameter: def.name,
      message: "Valeur runtimeDefault invalide.",
    });
    return false;
  }
  return true;
}

export function resolveRuntimeParameters(
  input: RuntimeParameterResolutionInput,
): RuntimeParameterResolutionResult {
  const errors: RuntimeParameterError[] = [];
  const definitions = input.definitions;
  if (definitions.length > MAX_BUSINESS_VIEW_PARAMETERS) {
    return {
      ok: false,
      errors: [
        {
          code: "PARAMETER_BUDGET_EXCEEDED",
          message: `Trop de paramètres (max ${MAX_BUSINESS_VIEW_PARAMETERS}).`,
        },
      ],
    };
  }
  const budgetError = assertBudget(input.sources);
  if (budgetError !== null) return { ok: false, errors: [budgetError] };

  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  const sourceRecords = input.sources as Record<string, unknown>;
  for (const sourceKey of Object.keys(sourceRecords)) {
    if (!RUNTIME_PARAMETER_SOURCES.includes(sourceKey as ParameterSource)) {
      errors.push({
        code: "UNKNOWN_PARAMETER_SOURCE",
        message: `Source de paramètre inconnue : '${sourceKey}'.`,
      });
      continue;
    }
    const rawSource = sourceRecords[sourceKey];
    if (rawSource === undefined) continue;
    if (!isRecord(rawSource)) {
      errors.push({
        code: "INVALID_PARAMETER_VALUE",
        message: `La source '${sourceKey}' doit être un objet.`,
      });
      continue;
    }
    for (const [name] of Object.entries(rawSource)) {
      const def = byName.get(name);
      if (def === undefined) {
        errors.push({
          code: "UNKNOWN_PARAMETER",
          parameter: name,
          message: `Paramètre inconnu : '${name}'.`,
        });
        continue;
      }
      if (!parameterSourceAllowed(def, sourceKey as ParameterSource)) {
        errors.push({
          code: "SOURCE_NOT_ALLOWED",
          parameter: name,
          message: `La source '${sourceKey}' n'est pas autorisée pour '${name}'.`,
        });
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  const defaultsView = asRecord(input.runtimeDefaultsView);
  const defaultsAttachment = asRecord(input.runtimeDefaultsAttachment);
  for (const [name, value] of Object.entries(defaultsAttachment)) {
    const def = byName.get(name);
    if (def === undefined) {
      errors.push({
        code: "RUNTIME_DEFAULT_UNKNOWN_PARAMETER",
        parameter: name,
        message: `runtimeDefaults d'attachement référence un paramètre inconnu : '${name}'.`,
      });
      continue;
    }
    validateDefault(def, value, errors);
  }
  for (const [name, value] of Object.entries(defaultsView)) {
    const def = byName.get(name);
    if (def === undefined) {
      errors.push({
        code: "RUNTIME_DEFAULT_UNKNOWN_PARAMETER",
        parameter: name,
        message: `runtimeDefaults de vue référence un paramètre inconnu : '${name}'.`,
      });
      continue;
    }
    validateDefault(def, value, errors);
  }
  if (errors.length > 0) return { ok: false, errors };

  const values: Record<string, unknown> = {};
  const origins: Record<string, RuntimeParameterOrigin> = {};
  const maskedValues: Record<string, unknown> = {};

  for (const def of definitions) {
    const allowed = effectiveParameterSources(def);
    let found = false;
    for (const source of RUNTIME_PARAMETER_SOURCES) {
      if (!allowed.includes(source)) continue;
      const sourceRecord = asRecord(sourceRecords[source]);
      if (!Object.hasOwn(sourceRecord, def.name)) continue;
      const rawValue = sourceRecord[def.name];
      if (rawValue === null) {
        if (def.nullable !== true) {
          errors.push({
            code: "INVALID_PARAMETER_VALUE",
            parameter: def.name,
            message: `null explicite interdit pour '${def.name}'.`,
          });
          found = true;
          break;
        }
        values[def.name] = null;
        origins[def.name] = "null";
        maskedValues[def.name] = null;
        found = true;
        break;
      }
      if (!validateBusinessViewParameterValue(def, rawValue)) {
        errors.push({
          code: "INVALID_PARAMETER_VALUE",
          parameter: def.name,
          message: `Valeur invalide pour '${def.name}'.`,
        });
        found = true;
        break;
      }
      values[def.name] = rawValue;
      origins[def.name] = source;
      maskedValues[def.name] = def.sensitive === true ? REDACTED : rawValue;
      found = true;
      break;
    }
    if (found) continue;

    let defaultApplied = false;
    for (const [defaults, origin] of [
      [defaultsAttachment, "runtimeDefaultAttachment"],
      [defaultsView, "runtimeDefaultView"],
    ] as const) {
      if (!Object.hasOwn(defaults, def.name)) continue;
      const fallback = defaults[def.name];
      values[def.name] = fallback;
      origins[def.name] = origin;
      maskedValues[def.name] = def.sensitive === true ? REDACTED : fallback;
      defaultApplied = true;
      break;
    }
    if (defaultApplied) continue;

    if (def.required === true) {
      errors.push({
        code: "MISSING_PARAMETER",
        parameter: def.name,
        message: `Paramètre requis manquant : '${def.name}'.`,
      });
    } else if (def.nullable === true) {
      values[def.name] = null;
      origins[def.name] = "null";
      maskedValues[def.name] = null;
    } else {
      errors.push({
        code: "MISSING_PARAMETER",
        parameter: def.name,
        message: `Paramètre manquant : '${def.name}'.`,
      });
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { values, origins, maskedValues } };
}
