/**
 * Statuts de qualification d'une fiche de collecte (ADR-0067 §2).
 * Métadonnées versionnées avec le snapshot de la fiche, jamais des champs.
 */

export const STATUS_KEY_PATTERN = /^[a-z0-9_]+$/;
export const MAX_STATUS_LABEL = 80;
export const MAX_STATUS_COLOR = 20;

export type FicheStatusDefinition = {
  key: string;
  label: string;
  order: number;
  color?: string;
  isDefault: boolean;
  archivedAt: string | null;
  updatedAt: string;
};

export type FicheStatusIssueCode =
  | "status_not_object"
  | "status_key_invalid"
  | "status_key_duplicate"
  | "status_label_missing"
  | "status_label_too_long"
  | "status_color_too_long"
  | "status_archived_invalid"
  | "status_updated_invalid"
  | "status_default_missing"
  | "status_default_multiple"
  | "status_default_wrong_key";

export type FicheStatusIssue = Readonly<{
  code: FicheStatusIssueCode;
  message: string;
  index?: number;
  indices?: readonly number[];
  key?: string;
  expected?: string;
}>;

export type FicheStatusParseResult =
  | { ok: true; value: FicheStatusDefinition[] }
  | { ok: false; errors: string[]; issues: readonly FicheStatusIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function parseFicheStatusesDetailed(
  input: unknown,
  now = new Date().toISOString(),
): FicheStatusParseResult {
  if (input === undefined || input === null) return { ok: true, value: [] };
  if (!Array.isArray(input)) {
    return {
      ok: false,
      errors: ["Statuts de qualification invalides"],
      issues: [{ code: "status_not_object", message: "Statuts de qualification invalides" }],
    };
  }

  const errors: string[] = [];
  const issues: FicheStatusIssue[] = [];
  const seen = new Set<string>();
  const statuses: FicheStatusDefinition[] = [];
  const defaultIndices: number[] = [];
  const wrongDefaultKeyIndices: number[] = [];
  let defaultCount = 0;

  input.forEach((raw, index) => {
    if (!isRecord(raw)) {
      const message = "Statut de qualification invalide";
      errors.push(message);
      issues.push({ code: "status_not_object", message, index });
      return;
    }
    const key = text(raw.key);
    if (!STATUS_KEY_PATTERN.test(key)) {
      const message = `Clé de statut invalide : ${key === "" ? "(vide)" : key}`;
      errors.push(message);
      issues.push({ code: "status_key_invalid", message, index, ...(key === "" ? {} : { key }) });
      return;
    }
    if (seen.has(key)) {
      const message = `Statut en double : ${key}`;
      errors.push(message);
      issues.push({ code: "status_key_duplicate", message, index, key });
      return;
    }
    seen.add(key);
    const label = text(raw.label);
    if (label === "") {
      const message = `Libellé obligatoire (statut ${key})`;
      errors.push(message);
      issues.push({ code: "status_label_missing", message, index, key });
      return;
    }
    if (label.length > MAX_STATUS_LABEL) {
      const message = `Libellé trop long (statut ${key})`;
      errors.push(message);
      issues.push({ code: "status_label_too_long", message, index, key });
      return;
    }
    const orderRaw = raw.order;
    const order =
      typeof orderRaw === "number" && Number.isInteger(orderRaw) ? orderRaw : statuses.length;
    const color = text(raw.color);
    if (color.length > MAX_STATUS_COLOR) {
      const message = `Couleur trop longue (statut ${key})`;
      errors.push(message);
      issues.push({ code: "status_color_too_long", message, index, key });
      return;
    }
    const archivedAt =
      raw.archivedAt === null || raw.archivedAt === undefined ? null : isoDate(raw.archivedAt);
    if (raw.archivedAt !== null && raw.archivedAt !== undefined && archivedAt === null) {
      const message = `Date d'archivage invalide (statut ${key})`;
      errors.push(message);
      issues.push({ code: "status_archived_invalid", message, index, key });
      return;
    }
    const updatedAt = raw.updatedAt === undefined ? now : isoDate(raw.updatedAt);
    if (updatedAt === null) {
      const message = `Date de mise à jour invalide (statut ${key})`;
      errors.push(message);
      issues.push({ code: "status_updated_invalid", message, index, key });
      return;
    }
    const isDefault = raw.isDefault === true;
    if (isDefault) {
      defaultCount += 1;
      defaultIndices.push(index);
    } else if (raw.default === true || (raw.isDefault !== undefined && raw.default === true)) {
      wrongDefaultKeyIndices.push(index);
    }
    statuses.push({
      key,
      label,
      order,
      ...(color === "" ? {} : { color }),
      isDefault,
      archivedAt,
      updatedAt,
    });
  });

  if (defaultCount > 1) {
    const message = "Un seul statut par défaut est autorisé";
    errors.push(message);
    issues.push({
      code: "status_default_multiple",
      message,
      indices: [...defaultIndices],
      expected: "un seul statut avec isDefault: true",
    });
  }
  if (statuses.length > 0 && defaultCount === 0) {
    const message = "Un statut par défaut est obligatoire";
    errors.push(message);
    issues.push({
      code: "status_default_missing",
      message,
      ...(wrongDefaultKeyIndices.length > 0 ? { indices: [...wrongDefaultKeyIndices] } : {}),
      expected: "un statut avec isDefault: true",
    });
    if (wrongDefaultKeyIndices.length > 0) {
      issues.push({
        code: "status_default_wrong_key",
        message: "Le marqueur de statut par défaut doit être isDefault (pas default)",
        indices: [...wrongDefaultKeyIndices],
        expected: "isDefault",
      });
    }
  }
  if (errors.length > 0) return { ok: false, errors, issues };

  statuses.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, "fr"));
  return { ok: true, value: statuses };
}

export function parseFicheStatuses(
  input: unknown,
  now = new Date().toISOString(),
): { ok: true; value: FicheStatusDefinition[] } | { ok: false; errors: string[] } {
  const result = parseFicheStatusesDetailed(input, now);
  if (result.ok) return result;
  return { ok: false, errors: result.errors };
}

export function findFicheStatus(
  statuses: readonly FicheStatusDefinition[] | undefined,
  key: string | null | undefined,
): FicheStatusDefinition | null {
  if (statuses === undefined || key === null || key === undefined) return null;
  return statuses.find((status) => status.key === key) ?? null;
}

export function defaultFicheStatusKey(
  statuses: readonly FicheStatusDefinition[] | undefined,
): string | null {
  return statuses?.find((status) => status.isDefault && status.archivedAt === null)?.key ?? null;
}
