/** Contrat de données public d'une vue métier exposée à un template.
 * Le cœur fournit uniquement les données ; le rendu UI reste au template. */
export type TemplateBusinessViewColumn = Readonly<{
  key: string;
  label?: string;
  type: "string" | "number" | "boolean" | "date" | "datetime" | "multi" | "select";
}>;

export type TemplateBusinessViewData = Readonly<{
  columns: readonly TemplateBusinessViewColumn[];
  rows: readonly (readonly unknown[])[];
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  resolvedParameters: Readonly<Record<string, unknown>>;
  executedAt: string;
  contractVersion: number;
  visualizationHint?: Readonly<Record<string, unknown>>;
}>;

export function isTemplateBusinessViewData(value: unknown): value is TemplateBusinessViewData {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record.columns) &&
    Array.isArray(record.rows) &&
    typeof record.rowCount === "number" &&
    typeof record.truncated === "boolean"
  );
}
