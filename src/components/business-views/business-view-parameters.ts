import {
  type BusinessViewParameterDefinition,
  effectiveParameterSources,
  reservedParameterKind,
} from "@/domain/business-views/parameter-contract";

export function extractBusinessViewParameterDefinitions(
  plan: unknown,
): BusinessViewParameterDefinition[] {
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return [];
  const envelope = plan as Record<string, unknown>;
  const body =
    envelope.plan !== null && typeof envelope.plan === "object" && !Array.isArray(envelope.plan)
      ? (envelope.plan as Record<string, unknown>)
      : envelope;
  return Array.isArray(body.parameters)
    ? (body.parameters as BusinessViewParameterDefinition[])
    : [];
}

export function parameterDisplayLabel(definition: BusinessViewParameterDefinition): string {
  return definition.label ?? definition.name.replace(/_/g, " ");
}

export function formatParameterValue(
  definition: BusinessViewParameterDefinition,
  value: unknown,
): string {
  if (value === null || value === undefined) return "Vide";
  if (definition.type === "boolean") return value === true ? "Oui" : "Non";
  if (definition.type === "enum" || definition.type === "multi") {
    const labels = new Map(
      (definition.options ?? []).map((option) => [option.value, option.label]),
    );
    if (Array.isArray(value))
      return value.map((item) => labels.get(String(item)) ?? String(item)).join(", ");
    return labels.get(String(value)) ?? String(value);
  }
  return String(value);
}

export function cloneRuntimeDefaults(
  defaults: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(defaults ?? {})) as Record<string, unknown>;
}

export function effectiveDisplaySources(definition: BusinessViewParameterDefinition) {
  return effectiveParameterSources(definition);
}

export function isServerOnlyParameter(definition: BusinessViewParameterDefinition): boolean {
  if (reservedParameterKind(definition.name) !== undefined) return true;
  return effectiveParameterSources(definition).every(
    (source) => source === "system" || source === "actor",
  );
}

export function formatParameterDefaultInput(
  definition: BusinessViewParameterDefinition,
  value: unknown,
): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (definition.type === "boolean") return value === true ? "true" : "false";
  return String(value);
}

export function parseParameterDefaultInput(
  definition: BusinessViewParameterDefinition,
  raw: string,
): unknown | undefined {
  if (definition.type === "integer") {
    if (raw.trim() === "") return undefined;
    return Number(raw);
  }
  if (definition.type === "number") {
    if (raw.trim() === "") return undefined;
    return Number(raw);
  }
  if (definition.type === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    return undefined;
  }
  if (definition.type === "multi") {
    if (raw.trim() === "") return undefined;
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return raw;
}
