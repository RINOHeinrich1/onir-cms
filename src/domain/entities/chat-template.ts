import type { FicheStatusDefinition } from "@/domain/entities/fiche-status";
import type { FileFieldConstraints } from "@/domain/file-field-constraints";
import type { TemplateSimpleSettings } from "@/domain/template-settings";

/**
 * Schéma de définition d'une fiche de collecte (pure, sans framework).
 * Une définition décrit les champs à collecter (dont champs fichier), le
 * prompt effectif et le rendu du livrable. Elle est portée par les snapshots
 * `chatbot_configs.fiche_definitions` et `fiches.definition`.
 */

export const TEMPLATE_FIELD_TYPES = [
  "text",
  "textarea",
  "select",
  "multi",
  "url",
  "email",
  "number",
  "integer",
  "date",
  "datetime",
  "image",
  "file",
] as const;

export const FICHE_REFERENCE_FIELD_TYPES = ["fiche", "tableau_de_fiches"] as const;

export type FicheReferenceFieldType = (typeof FICHE_REFERENCE_FIELD_TYPES)[number];

export type TemplateFieldType = (typeof TEMPLATE_FIELD_TYPES)[number] | FicheReferenceFieldType;

export function isFicheReferenceFieldType(value: string): value is FicheReferenceFieldType {
  return (FICHE_REFERENCE_FIELD_TYPES as readonly string[]).includes(value);
}

export function isTemplateFieldType(value: string): value is TemplateFieldType {
  return (
    (TEMPLATE_FIELD_TYPES as readonly string[]).includes(value) || isFicheReferenceFieldType(value)
  );
}

export type TemplateRequiredIf = {
  field: string;
  equals: string;
};

export type TemplateField = {
  name: string;
  label: string;
  type: TemplateFieldType;
  required: boolean;
  options?: string[];
  requiredIf?: TemplateRequiredIf;
  /** Exemple de réponse attendue (aide à la saisie et aperçu). */
  example?: string;
  /** Contraintes d'un champ `file` (ADR-0034). */
  file?: FileFieldConstraints;
  /** Unité d'affichage d'un champ `number` (ex. "€", "Ar"). */
  unit?: string;
  /** Fiche modèle d'un champ `fiche` ou `tableau_de_fiches` (ADR-0083). */
  ficheKey?: string;
  /** Politique de valeur par défaut / auto-génération (ADR-0189). */
  defaultPolicy?: FieldDefaultPolicy;
  /** Moment d'application de la politique. */
  applyOn?: "create" | "create_and_update";
  /** Recalcul automatique à la mise à jour. */
  autoUpdate?: boolean;
};

export type FieldDefaultPolicy =
  | { kind: "literal"; value: string | number | boolean | string[] }
  | { kind: "now" }
  | { kind: "today" }
  | { kind: "uuid" }
  | { kind: "autoIncrement" };

export type TemplateDefinition = {
  key: string;
  label: string;
  description: string;
  systemPrompt: string;
  fields: TemplateField[];
  renderTemplate: string;
  /** Réglages du mode Simple (facultatif : anciens modèles sans ce bloc). */
  simple?: TemplateSimpleSettings;
  /** Statuts de qualification versionnés avec le snapshot (ADR-0067). */
  statuses?: FicheStatusDefinition[];
  /** Schémas des sous-fiches référencées (ADR-0083). */
  subFiches?: TemplateDefinition[];
  /** Origine du snapshot, si la définition vient d'une fiche de collecte. */
  sourceFicheId?: string;
  sourceVersion?: number;
};
