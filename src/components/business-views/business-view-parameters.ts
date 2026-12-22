import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";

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
