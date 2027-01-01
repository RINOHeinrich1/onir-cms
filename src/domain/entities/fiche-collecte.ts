import type { TemplateField } from "@/domain/entities/chat-template";
import {
  type FicheStatusDefinition,
  type FicheStatusIssue,
  parseFicheStatusesDetailed,
} from "@/domain/entities/fiche-status";
import { validateTemplateDefinition } from "@/domain/template-schema";

const FICHE_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Génère une clé technique stable à partir du libellé. */
export function ficheKeyFromLabel(label: string): string {
  const normalized = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return normalized === "" ? "fiche" : normalized;
}
const MAX_LABEL = 160;
const MAX_TEXT = 4000;

/**
 * Fiche de collecte réutilisable, indépendante d'un chatbot (ADR-0049 §2/§6).
 * Le contenu est versionné : chaque édition crée une nouvelle version
 * immuable ; un chatbot qui importe une fiche en conserve un snapshot.
 */
export type FicheCollecte = {
  id: string;
  organizationId: string;
  key: string;
  label: string;
  description: string;
  intent: string;
  fields: TemplateField[];
  statuses: FicheStatusDefinition[];
  renderTemplate: string;
  instructions: string;
  version: number;
  /** Modèle système par défaut (ADR-0140). */
  isDefault?: boolean;
  /** Modèle par défaut verrouillé : duplication uniquement. */
  locked?: boolean;
  /** Stratégie de récupération du modèle (ADR-0141). */
  retrieval?: import("@/domain/fiche-retrieval").FicheRetrievalConfig;
  scopeMode?: "global" | "restricted";
  chatLinkIds?: string[];
  /** Permission appliquée aux nouvelles fiches du modèle. */
  defaultScopeMode?: "global" | "restricted" | "none";
  defaultChatLinkIds?: string[];
  ownershipPolicy?: "shared" | "owner";
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FicheCollecteInput = {
  key: string;
  label: string;
  description: string;
  intent: string;
  fields: TemplateField[];
  statuses: FicheStatusDefinition[];
  renderTemplate: string;
  instructions: string;
  ownershipPolicy?: "shared" | "owner";
};

export type FicheCollecteValidationError = string;
export type FicheCollecteStatusIssue = FicheStatusIssue;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Valide et normalise une fiche réutilisable (réutilise le schéma de champs). */
export function validateFicheCollecte(
  input: unknown,
):
  | { ok: true; value: FicheCollecteInput }
  | { ok: false; errors: string[]; statusIssues?: readonly FicheCollecteStatusIssue[] } {
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const errors: string[] = [];
  let statusIssues: readonly FicheCollecteStatusIssue[] | undefined;

  const label = text(source.label);
  const key = text(source.key) === "" ? ficheKeyFromLabel(label) : text(source.key);
  if (!FICHE_KEY_PATTERN.test(key)) {
    errors.push("Clé invalide (minuscules, chiffres et tirets, ex. « hotel »)");
  }
  if (label === "") {
    errors.push("Libellé obligatoire");
  } else if (label.length > MAX_LABEL) {
    errors.push(`Libellé trop long (${MAX_LABEL} caractères maximum)`);
  }
  const renderTemplate = text(source.renderTemplate);
  const validated = validateTemplateDefinition({
    key,
    label,
    description: text(source.description),
    systemPrompt: "validation",
    fields: source.fields,
    statuses: source.statuses,
    renderTemplate,
  });
  if (!validated.ok) {
    errors.push(...validated.errors);
    const parsedStatuses = parseFicheStatusesDetailed(source.statuses);
    if (!parsedStatuses.ok) statusIssues = parsedStatuses.issues;
  }
  const ownershipPolicy = source.ownershipPolicy === undefined ? "shared" : source.ownershipPolicy;
  if (ownershipPolicy !== "shared" && ownershipPolicy !== "owner")
    errors.push("Politique de propriété invalide");
  if (
    ownershipPolicy === "owner" &&
    validated.ok &&
    validated.value.fields.some((field) => field.name === "owner_id")
  )
    errors.push("owner_id est une métadonnée système réservée");
  if (errors.length > 0)
    return { ok: false, errors, ...(statusIssues === undefined ? {} : { statusIssues }) };

  return {
    ok: true,
    value: {
      key,
      label,
      ...(source.ownershipPolicy === undefined
        ? {}
        : { ownershipPolicy: ownershipPolicy as "shared" | "owner" }),
      description: text(source.description).slice(0, MAX_TEXT),
      intent: text(source.intent).slice(0, MAX_TEXT),
      fields: validated.ok ? validated.value.fields : [],
      statuses: validated.ok ? (validated.value.statuses ?? []) : [],
      renderTemplate,
      instructions: text(source.instructions).slice(0, MAX_TEXT),
    },
  };
}

/** Copie une fiche réutilisable vers l'entrée de configuration d'un chatbot. */
export function ficheToDefinitionSnapshot(
  fiche: FicheCollecte,
): FicheCollecteInput & { sourceFicheId: string; sourceVersion: number } {
  return {
    key: fiche.key,
    label: fiche.label,
    description: fiche.description,
    intent: fiche.intent,
    fields: fiche.fields,
    statuses: fiche.statuses,
    renderTemplate: fiche.renderTemplate,
    instructions: fiche.instructions,
    sourceFicheId: fiche.id,
    sourceVersion: fiche.version,
  };
}
