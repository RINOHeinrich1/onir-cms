/**
 * Variables du moteur de rendu (B004) — documentées, calculées côté serveur.
 * - `buildServerVariables` : contexte de la conversation (utilisateur/visiteur).
 * - `buildRenderVariables` : valeurs + dérivés (`multi` → puces, `select` →
 *   booléens `<nom>_<valeur>`, `champs_guide` enrichi pour les prompts).
 */

import { appUserContext } from "@/domain/app-user-rules";
import type { AppUser } from "@/domain/entities/app-user";
import type { Conversation } from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { buildFieldsGuide } from "@/domain/field-guide";

export type ServerVariableContext = {
  mode: "specifique" | "standard";
  appUser: AppUser | null;
  conversation: Conversation | null;
};

/**
 * Variables serveur documentées : `date`, `visitor_nom`, `visitor_email`,
 * `visitor_identifie`, `app_user_nom`, `app_user_prenom`, `app_user_nature`,
 * `app_user_nature_label`, `app_user_email`, `app_user_activite`,
 * `app_user_fonction`, `app_user_contexte`, `app_user_connu`, `visiteur_connu`,
 * `app_user_present` (rendu : un utilisateur est rattaché).
 */
export function buildServerVariables(context: ServerVariableContext): Record<string, string> {
  const { mode, appUser, conversation } = context;
  const hasAppUser = mode === "specifique" && appUser !== null;
  const values: Record<string, string> = {
    date: new Date().toISOString().slice(0, 10),
    visitor_nom: conversation?.visitorNom ?? "",
    visitor_email: conversation?.visitorEmail ?? "",
    visitor_identifie: mode === "standard" ? "1" : "",
    app_user_nom: appUser?.nom ?? "",
    app_user_prenom: appUser?.prenom ?? "",
    app_user_nature: appUser?.nature ?? "",
    app_user_nature_label:
      appUser?.nature === "physique"
        ? "personne physique"
        : appUser?.nature === "morale"
          ? "personne morale"
          : "",
    app_user_email: appUser?.email ?? "",
    app_user_activite: appUser?.activite ?? "",
    app_user_fonction: appUser?.fonction ?? "",
    app_user_contexte: appUser ? appUserContext(appUser) : "",
    app_user_connu: hasAppUser ? "1" : "",
    visiteur_connu: hasAppUser ? "" : "1",
    app_user_present: appUser ? "1" : "",
  };
  // Compatibilité des templates déjà enregistrés : les variables historiques
  // restent résolues en parallèle des nouvelles variables app_user_*.
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith("app_user_")) values[key.replace("app_user_", "prospect_")] = value;
  }
  return values;
}

/**
 * Variables de rendu : valeurs brutes + dérivés.
 * `extra` porte les variables libres (`date` de la fiche, `app_user_*`…).
 */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((entry) => cellText(entry)).join(", ");
  if (typeof value === "object") return "";
  return "";
}

function renderChildFiche(definition: TemplateDefinition | undefined, value: unknown): string {
  if (
    definition === undefined ||
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return "";
  }
  const data = value as Record<string, unknown>;
  return definition.fields
    .map((field) => `- **${field.label}** : ${cellText(data[field.name])}`)
    .filter((line) => !line.endsWith(" : "))
    .join("\n");
}

function renderChildTable(definition: TemplateDefinition | undefined, value: unknown): string {
  if (definition === undefined || !Array.isArray(value) || value.length === 0) return "";
  const fields = definition.fields.filter((field) => field.type !== "file");
  const header = `| ${fields.map((field) => field.label).join(" | ")} |`;
  const separator = `| ${fields.map(() => "---").join(" | ")} |`;
  const rows = value
    .filter(
      (row): row is Record<string, unknown> =>
        row !== null && typeof row === "object" && !Array.isArray(row),
    )
    .map(
      (row) =>
        `| ${fields
          .map((field) => cellText(row[field.name]).replaceAll("|", "\\|"))
          .join(" | ")} |`,
    );
  return ["", header, separator, ...rows, ""].join("\n");
}

export function buildRenderVariables(
  definition: TemplateDefinition,
  data: Record<string, unknown>,
  serverVars: Record<string, string>,
  extra: Record<string, string> = {},
  /** Noms de pièces jointes par champ fichier (ADR-0034). */
  fileValues: Record<string, string[]> = {},
): Record<string, string> {
  const vars: Record<string, string> = { ...serverVars, ...extra };

  for (const field of definition.fields) {
    if (field.type === "file") {
      const names = fileValues[field.name] ?? [];
      vars[field.name] = names.map((name) => `- ${name}`).join("\n");
      continue;
    }
    const value = data[field.name];
    if (field.type === "fiche" || field.type === "tableau_de_fiches") {
      const child = definition.subFiches?.find((entry) => entry.key === field.ficheKey);
      vars[field.name] =
        field.type === "fiche" ? renderChildFiche(child, value) : renderChildTable(child, value);
      continue;
    }
    if (field.type === "multi") {
      const items = Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
        : [];
      vars[field.name] = items.map((item) => `- ${item}`).join("\n");
      continue;
    }
    const text =
      typeof value === "string"
        ? value
        : typeof value === "number" && Number.isFinite(value)
          ? String(value)
          : "";
    vars[field.name] = text;
    if (field.type === "select" && text !== "") {
      vars[`${field.name}_${text}`] = "1";
    }
  }

  vars.champs_guide = buildFieldsGuide(definition.fields, {
    label: "Informations à réunir :",
    includeTechnicalNames: false,
  });

  return vars;
}
