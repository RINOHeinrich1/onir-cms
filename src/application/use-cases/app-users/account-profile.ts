import { createHash } from "node:crypto";
import { ConflictError, ValidationError } from "@/application/errors";
import {
  type AccountProfile,
  type AccountProfileField,
  type AccountProfilePatch,
  type AccountProfileValue,
  profileValue,
  safeProfileKey,
} from "@/domain/account-profile";
import { isTemplateFieldType, type TemplateField } from "@/domain/entities/chat-template";
import { validateTemplateData } from "@/domain/validate-template-data";

export type AccountProfileModel = { id: string; version: number; fields: TemplateField[] };
export type AccountProfileSnapshot = {
  userId: string;
  linkId: string;
  nom: string;
  prenom: string;
  email: string;
  storedModelId: string | null;
  storedVersion: number | null;
  data: Record<string, unknown>;
  /** Valeurs SQL exactes (pas de troncature timestamp côté JS). */
  rowVersion: string;
  model: AccountProfileModel | null;
};

function present(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    !(typeof value === "string" && value.trim() === "") &&
    !(Array.isArray(value) && value.length === 0)
  );
}

const IDENTITY = new Set(["nom", "prenom", "email"]);
const EDITABLE = new Set([
  "text",
  "textarea",
  "email",
  "url",
  "number",
  "integer",
  "date",
  "datetime",
  "select",
  "multi",
]);
function editable(field: TemplateField): boolean {
  return (
    EDITABLE.has(field.type) &&
    !IDENTITY.has(field.name) &&
    safeProfileKey(field.name) &&
    (field.defaultPolicy === undefined || field.defaultPolicy.kind === "literal") &&
    field.autoUpdate !== true
  );
}
function compatible(snapshot: AccountProfileSnapshot): boolean {
  const model = snapshot.model;
  if (model === null) return true;
  if (snapshot.storedModelId === null) {
    return snapshot.storedVersion === null && Object.keys(snapshot.data).length === 0;
  }
  return (
    snapshot.storedModelId === model.id &&
    (snapshot.storedVersion === null || snapshot.storedVersion <= model.version)
  );
}
function assertCompatible(snapshot: AccountProfileSnapshot): void {
  if (!compatible(snapshot)) {
    throw new ConflictError("Le modèle de votre profil a changé. Contactez l’administrateur.");
  }
}
function revision(snapshot: AccountProfileSnapshot): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        snapshot.userId,
        snapshot.linkId,
        snapshot.rowVersion,
        snapshot.model?.id ?? null,
        snapshot.model?.version ?? null,
      ]),
    )
    .digest("hex");
}

function fieldDto(field: TemplateField, data: Record<string, unknown>): AccountProfileField {
  const value = Object.hasOwn(data, field.name) ? data[field.name] : undefined;
  const canEdit = editable(field);
  // Aucune URL/référence de stockage, ni contenu d'une sous-fiche opaque.
  return {
    name: field.name,
    label: field.label,
    type: field.type,
    required: field.required === true,
    editable: canEdit,
    present: present(value),
    ...(field.options === undefined ? {} : { options: field.options }),
    ...(field.requiredIf === undefined ? {} : { requiredIf: field.requiredIf }),
    ...(EDITABLE.has(field.type) && profileValue(value) ? { value } : {}),
  };
}

export function accountProfileDto(snapshot: AccountProfileSnapshot): AccountProfile {
  assertCompatible(snapshot);
  return {
    nom: snapshot.nom,
    prenom: snapshot.prenom,
    email: snapshot.email,
    revision: revision(snapshot),
    modelVersion: snapshot.model?.version ?? null,
    fields: (snapshot.model?.fields ?? [])
      .filter((field) => safeProfileKey(field.name) && !IDENTITY.has(field.name))
      .map((field) => fieldDto(field, snapshot.data)),
  };
}

function assertValue(field: TemplateField, value: AccountProfileValue): void {
  // Valeur vide explicite : vérifiée ensuite sur les données effectives.
  if (value === null || (value === "" && !["number", "integer", "multi"].includes(field.type)))
    return;
  const valid =
    field.type === "number"
      ? typeof value === "number"
      : field.type === "integer"
        ? typeof value === "number" && Number.isInteger(value)
        : field.type === "multi"
          ? Array.isArray(value) &&
            value.every((entry) => field.options?.includes(entry) === true) &&
            new Set(value).size === value.length
          : field.type === "select"
            ? typeof value === "string" && field.options?.includes(value) === true
            : typeof value === "string";
  if (!valid) throw new ValidationError(`« ${field.label} » : valeur invalide`);
}

export function prepareAccountProfileUpdate(
  snapshot: AccountProfileSnapshot,
  patch: AccountProfilePatch,
) {
  assertCompatible(snapshot);
  if (patch.revision !== revision(snapshot)) {
    throw new ConflictError(
      "Votre profil ou son modèle a été modifié. Rechargez avant de réessayer.",
    );
  }
  const nom = patch.nom?.trim() ?? snapshot.nom;
  const prenom = patch.prenom?.trim() ?? snapshot.prenom;
  if (nom === "") throw new ValidationError("Le nom est obligatoire");
  const model = snapshot.model;
  const changes = patch.profileData ?? {};
  if (model === null && Object.keys(changes).length > 0)
    throw new ValidationError("Aucun modèle de profil configuré");
  // Preserve every historical key, including unknown, readonly and explicit empties.
  const data = { ...snapshot.data };
  if (model !== null) {
    const byName = new Map(model.fields.map((field) => [field.name, field]));
    for (const [name, value] of Object.entries(changes)) {
      const field = byName.get(name);
      if (field === undefined || !editable(field)) {
        throw new ValidationError("Champ de profil non modifiable");
      }
      assertValue(field, value);
      data[name] = value;
    }

    // The default profile model contains nom/prenom. They represent the same
    // identity as the top-level account, not a second editable field. Email is
    // always the verified credential. Only canonical identity fields defined by
    // the model are mirrored to its JSON; no unrelated historical key is changed.
    const identity = { nom, prenom, email: snapshot.email };
    for (const field of model.fields) {
      if (!IDENTITY.has(field.name)) continue;
      if (field.type !== "text" && !(field.name === "email" && field.type === "email"))
        throw new ConflictError("Champ d’identité incompatible avec le modèle de profil");
      data[field.name] = identity[field.name as keyof typeof identity];
    }
    const fields: TemplateField[] = [];
    for (const field of model.fields) {
      // Nested/unknown historical values are deliberately opaque and readonly.
      // Check requiredness and structure without walking or rewriting their contents.
      if (
        !isTemplateFieldType(field.type) ||
        field.type === "fiche" ||
        field.type === "tableau_de_fiches"
      ) {
        const value = data[field.name];
        const condition = field.requiredIf;
        const required =
          field.required ||
          (condition !== undefined &&
            typeof data[condition.field] === "string" &&
            (data[condition.field] as string).trim() === condition.equals);
        if (required && !present(value))
          throw new ValidationError(`« ${field.label} » est obligatoire`);
        if (
          present(value) &&
          ((field.type === "fiche" &&
            (value === null || typeof value !== "object" || Array.isArray(value))) ||
            (field.type === "tableau_de_fiches" &&
              (!Array.isArray(value) ||
                value.some(
                  (row) => row === null || typeof row !== "object" || Array.isArray(row),
                ))))
        )
          throw new ConflictError(`« ${field.label} » : donnée historique incompatible`);
        continue;
      }
      fields.push(field);
    }
    const validated = validateTemplateData(
      {
        key: "account-profile",
        label: "Profil",
        description: "",
        systemPrompt: "",
        renderTemplate: "{{fields}}",
        fields,
      },
      data,
      {},
      true,
      { allowFicheResource: () => true },
    );
    if (!validated.ok) throw new ValidationError(validated.errors.join(" ; "));
    // Normalize ONLY explicitly edited keys; absent keys and readonly data remain unchanged.
    for (const key of Object.keys(changes)) {
      if (Object.hasOwn(validated.value, key)) data[key] = validated.value[key];
    }
  }
  return {
    nom,
    prenom,
    data,
    modelId: model?.id ?? snapshot.storedModelId,
    modelVersion: model?.version ?? snapshot.storedVersion,
  };
}
