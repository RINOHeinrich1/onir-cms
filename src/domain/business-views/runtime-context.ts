import type { DataInputDeclaration } from "@/domain/data-contracts";
import type { BusinessViewParameterDefinition } from "./parameter-contract";

export type TrustedContext = {
  organizationId: string;
  actorId?: string;
  appUserId?: string;
  conversationId?: string;
  linkId?: string;
};

export function serverSources(
  definitions: readonly BusinessViewParameterDefinition[],
  context: TrustedContext,
  instant = new Date(),
) {
  const now = instant.toISOString();
  const values: Record<string, string | undefined> = {
    ...context,
    now,
    today: now.slice(0, 10),
    start_of_month: now.slice(0, 7) + "-01",
    start_of_year: now.slice(0, 4) + "-01-01",
  };
  const system: Record<string, unknown> = Object.create(null);
  const actor: Record<string, unknown> = Object.create(null);
  for (const def of definitions) {
    const key = def.name;
    const value = values[key];
    if (!Object.hasOwn(values, key) || value === undefined) continue;
    if (["organizationId", "now", "today", "start_of_month", "start_of_year"].includes(key)) {
      if (def.allowedSources?.includes("system")) system[key] = value;
    } else if (def.allowedSources?.includes("actor")) actor[key] = value;
  }
  return { system, actor };
}

export function declaredInputs(inputs: readonly DataInputDeclaration[], raw: unknown) {
  const src = raw === undefined ? {} : raw;
  if (!src || typeof src !== "object" || Array.isArray(src)) return null;
  const values = src as Record<string, unknown>;
  if (Object.keys(values).some((key) => !inputs.some((i) => i.key === key))) return null;
  for (const input of inputs) {
    if (!Object.hasOwn(values, input.key)) {
      if (input.required) return null;
      continue;
    }
    const value = values[input.key];
    // The view contract makes the final decision about explicit null.
    if (value === null) continue;
    if (input.type === "integer" ? !Number.isInteger(value) : typeof value !== input.type)
      return null;
    if (typeof value === "number" && !Number.isFinite(value)) return null;
  }
  return values;
}
