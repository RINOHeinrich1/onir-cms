import type { JsonSchemaValue } from "@/domain/data-contracts";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

export const TEMPLATE_FICHE_CONDITION_OPERATORS = [
  "eq",
  "neq",
  "contains",
  "startsWith",
  "gt",
  "gte",
  "lt",
  "lte",
  "empty",
  "notEmpty",
] as const;
export type TemplateFicheConditionOperator = (typeof TEMPLATE_FICHE_CONDITION_OPERATORS)[number];
export type TemplateFicheCondition = {
  field: string;
  operator: TemplateFicheConditionOperator;
  value?: JsonSchemaValue;
};

/** Valide et normalise les conditions racine d’un binding de template. */
export function compileTemplateFicheConditions(
  root: FicheCollecte,
  input: unknown,
): TemplateFicheCondition[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 20) throw new Error("Conditions invalides");
  const byName = new Map(root.fields.map((field) => [field.name, field]));
  return input.map((entry) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry))
      throw new Error("Condition invalide");
    const raw = entry as Record<string, unknown>;
    const fieldName = typeof raw.field === "string" ? raw.field : "";
    const field = byName.get(fieldName);
    if (field === undefined) throw new Error(`Champ de condition inconnu : ${fieldName}`);
    if (!(TEMPLATE_FICHE_CONDITION_OPERATORS as readonly string[]).includes(String(raw.operator)))
      throw new Error("Opérateur de condition invalide");
    const operator = raw.operator as TemplateFicheConditionOperator;
    if (operator === "empty" || operator === "notEmpty") {
      return { field: fieldName, operator };
    }
    if (
      raw.value === undefined ||
      raw.value === null ||
      Array.isArray(raw.value) ||
      typeof raw.value === "object"
    )
      throw new Error(`Valeur requise pour ${fieldName}`);
    if (typeof raw.value === "boolean") throw new Error(`Valeur invalide pour ${fieldName}`);
    return { field: fieldName, operator, value: raw.value as string | number };
  });
}
