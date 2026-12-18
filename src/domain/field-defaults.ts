import { randomUUID } from "node:crypto";
import type {
  FieldDefaultPolicy,
  TemplateDefinition,
  TemplateField,
} from "@/domain/entities/chat-template";

export type FieldDefaultMode = "create" | "update";

export type AppliedFieldDefault = {
  field: string;
  policyKind: FieldDefaultPolicy["kind"];
  value: unknown;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

export function isMissingFieldValue(value: unknown): boolean {
  return value === undefined || value === null;
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateFieldDefaultPolicy(field: TemplateField): string[] {
  const errors: string[] = [];
  const policy = field.defaultPolicy;
  if (policy === undefined) return errors;
  if (
    field.applyOn !== undefined &&
    field.applyOn !== "create" &&
    field.applyOn !== "create_and_update"
  ) {
    errors.push(`« ${field.label} » : applyOn invalide`);
  }
  if (field.autoUpdate === true && policy.kind !== "now" && policy.kind !== "today") {
    errors.push(`« ${field.label} » : autoUpdate réservé aux politiques now/today`);
  }
  if (field.autoUpdate === true && field.applyOn !== "create_and_update") {
    errors.push(`« ${field.label} » : autoUpdate exige applyOn="create_and_update"`);
  }
  if (policy.kind === "literal") {
    const value = policy.value;
    if (field.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value))
        errors.push(`« ${field.label} » : littéral numérique invalide`);
    } else if (field.type === "integer") {
      if (typeof value !== "number" || !Number.isInteger(value))
        errors.push(`« ${field.label} » : littéral entier invalide`);
    } else if (field.type === "datetime") {
      if (typeof value !== "string" || !DATETIME.test(value) || Number.isNaN(Date.parse(value)))
        errors.push(`« ${field.label} » : date/heure ISO invalide`);
    } else if (field.type === "select") {
      if (typeof value !== "string" || !(field.options ?? []).includes(value))
        errors.push(`« ${field.label} » : valeur select invalide`);
    } else if (field.type === "multi") {
      if (
        !Array.isArray(value) ||
        !value.every((v) => typeof v === "string" && (field.options ?? []).includes(v))
      )
        errors.push(`« ${field.label} » : valeurs multi invalides`);
    } else if (field.type === "date") {
      if (typeof value !== "string" || !validDate(value))
        errors.push(`« ${field.label} » : date ISO invalide`);
    } else if (["text", "textarea", "url", "email"].includes(field.type)) {
      if (typeof value !== "string") errors.push(`« ${field.label} » : littéral texte attendu`);
    } else {
      errors.push(`« ${field.label} » : littéral non supporté pour ce type`);
    }
  } else if (policy.kind === "uuid") {
    if (!["text", "textarea"].includes(field.type))
      errors.push(`« ${field.label} » : uuid réservé aux champs texte`);
  } else if (policy.kind === "autoIncrement") {
    if (field.type !== "number")
      errors.push(`« ${field.label} » : autoIncrement réservé aux champs number`);
  } else if (policy.kind === "today") {
    if (field.type !== "date") errors.push(`« ${field.label} » : today réservé aux champs date`);
  } else if (policy.kind === "now") {
    if (!["text", "textarea"].includes(field.type))
      errors.push(`« ${field.label} » : now réservé aux champs texte ISO (datetime via texte)`);
  }
  return errors;
}

export function validateDefinitionDefaults(definition: TemplateDefinition): string[] {
  return definition.fields.flatMap(validateFieldDefaultPolicy);
}

export function defaultPolicyLabel(policy: FieldDefaultPolicy): string {
  if (policy.kind === "literal") return "Valeur fixe";
  if (policy.kind === "now") return "Maintenant (ISO)";
  if (policy.kind === "today") return "Aujourd’hui";
  if (policy.kind === "uuid") return "UUID aléatoire";
  return "Auto-incrément";
}

export function localDefaultValue(policy: FieldDefaultPolicy, now = new Date()): unknown {
  if (policy.kind === "literal") return policy.value;
  if (policy.kind === "uuid") return randomUUID();
  if (policy.kind === "now") return now.toISOString();
  if (policy.kind === "today") return now.toISOString().slice(0, 10);
  return undefined;
}

export function shouldApplyDefault(field: TemplateField, mode: FieldDefaultMode): boolean {
  if (field.defaultPolicy === undefined) return false;
  if (mode === "update") return field.autoUpdate === true;
  if (field.applyOn === "create_and_update") return true;
  return true;
}

/** Ajoute les champs système created_at / updated_at aux nouveaux modèles de fiche. */
export function withSystemTimestampFields(definition: TemplateDefinition): TemplateDefinition {
  const names = new Set(definition.fields.map((field) => field.name));
  const extra: TemplateField[] = [];
  if (!names.has("created_at")) {
    extra.push({
      name: "created_at",
      label: "Créé le",
      type: "datetime",
      required: false,
      defaultPolicy: { kind: "now" },
      applyOn: "create",
      autoUpdate: false,
    });
  }
  if (!names.has("updated_at")) {
    extra.push({
      name: "updated_at",
      label: "Mis à jour le",
      type: "datetime",
      required: false,
      defaultPolicy: { kind: "now" },
      applyOn: "create_and_update",
      autoUpdate: true,
    });
  }
  if (extra.length === 0) return definition;
  return { ...definition, fields: [...definition.fields, ...extra] };
}
