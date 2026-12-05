import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type {
  OrganizationWebImportSettings,
  OrganizationWebImportSettingsRepository,
} from "@/application/ports/organization-web-import-settings-repository";

export type WebImportSettingsDependencies = {
  settings: OrganizationWebImportSettingsRepository;
};

export const WEB_IMPORT_LIMITS = {
  maxChars: { min: 4_000, max: 200_000 },
  maxPages: { min: 1, max: 20 },
  maxDepth: { min: 0, max: 3 },
  maxPageBytes: { min: 1_048_576, max: 5_242_880 },
  timeoutMs: { min: 5_000, max: 60_000 },
} as const;

export async function getWebImportSettings(
  deps: WebImportSettingsDependencies,
  actor: Actor,
): Promise<OrganizationWebImportSettings> {
  assertCan(actor, "ai:list");
  return deps.settings.get(organizationOf(actor));
}

export async function updateWebImportSettings(
  deps: WebImportSettingsDependencies,
  actor: Actor,
  input: unknown,
): Promise<OrganizationWebImportSettings> {
  assertCan(actor, "ai:manage");
  const value =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const parsed: OrganizationWebImportSettings = {
    maxChars: integer(value.maxChars, "Caractères", WEB_IMPORT_LIMITS.maxChars),
    maxPages: integer(value.maxPages, "Pages", WEB_IMPORT_LIMITS.maxPages),
    maxDepth: integer(value.maxDepth, "Profondeur", WEB_IMPORT_LIMITS.maxDepth),
    maxPageBytes: integer(value.maxPageBytes, "Taille par page", WEB_IMPORT_LIMITS.maxPageBytes),
    timeoutMs: integer(value.timeoutMs, "Timeout", WEB_IMPORT_LIMITS.timeoutMs),
  };
  return deps.settings.set(organizationOf(actor), parsed, actor.id);
}

function integer(value: unknown, label: string, bounds: { min: number; max: number }): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < bounds.min ||
    value > bounds.max
  ) {
    throw new ValidationError(
      `${label} : valeur entière attendue entre ${bounds.min} et ${bounds.max}`,
    );
  }
  return value;
}
