import type { TemplateBusinessViewData } from "./template-business-view-data";

export type TemplateBusinessViewSeriesPoint = Readonly<{
  label: string;
  value: number;
  raw: unknown;
}>;

export function formatTemplateBusinessViewValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (typeof value === "number")
    return Number.isFinite(value) ? value.toLocaleString("fr-FR") : "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function buildTemplateBusinessViewSeries(
  data: TemplateBusinessViewData,
  labelKey: string,
  valueKey: string,
): TemplateBusinessViewSeriesPoint[] {
  const labelIndex = data.columns.findIndex((column) => column.key === labelKey);
  const valueIndex = data.columns.findIndex((column) => column.key === valueKey);
  if (labelIndex < 0 || valueIndex < 0) return [];
  return data.rows.map((row) => ({
    label: formatTemplateBusinessViewValue(row[labelIndex]),
    value: Number(row[valueIndex] ?? 0),
    raw: row[valueIndex],
  }));
}

export function templateBusinessViewEmptyMessage(data: TemplateBusinessViewData): string {
  return data.emptyResult || data.rowCount === 0 ? "Aucune donnée pour ces paramètres." : "";
}
