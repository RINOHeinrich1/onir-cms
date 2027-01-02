import type { TemplateFormField } from "@/domain/template-contract";

export type LinkFicheCollectionTarget = {
  modelId: string;
  ficheKey: string;
  label: string;
  fields: TemplateFormField[];
  status?: string | null;
};

export type LinkFicheCollectionBinding = {
  fiches: LinkFicheCollectionTarget[];
  ownership: "shared" | "owner";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const FIELD_TYPES = new Set<TemplateFormField["type"]>([
  "text",
  "textarea",
  "number",
  "integer",
  "date",
  "datetime",
  "email",
  "url",
  "select",
  "multi",
  "file",
  "image",
  "fiche",
  "tableau_de_fiches",
]);

function parseField(value: unknown): TemplateFormField | null {
  if (!isRecord(value)) return null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const label = typeof value.label === "string" ? value.label.trim() : "";
  const type = typeof value.type === "string" ? value.type : "";
  if (name === "" || label === "" || !FIELD_TYPES.has(type as TemplateFormField["type"])) {
    return null;
  }
  return {
    name,
    label,
    type: type as TemplateFormField["type"],
    required: value.required === true,
    ...(Array.isArray(value.options)
      ? { options: value.options.filter((entry): entry is string => typeof entry === "string") }
      : {}),
    ...(typeof value.unit === "string" ? { unit: value.unit } : {}),
    ...(isRecord(value.file)
      ? {
          file: {
            ...(typeof value.file.accept === "string" ? { accept: value.file.accept } : {}),
            ...(typeof value.file.maxFiles === "number"
              ? { maxFiles: Number(value.file.maxFiles) }
              : {}),
            ...(typeof value.file.maxBytes === "number"
              ? { maxBytes: Number(value.file.maxBytes) }
              : {}),
          },
        }
      : {}),
    ...(typeof value.ficheKey === "string" ? { ficheKey: value.ficheKey } : {}),
  };
}

/** Normalise un binding persisté / reçu API ; retourne null si invalide. */
export function parseLinkFicheCollectionBinding(
  input: unknown,
): { ok: true; value: LinkFicheCollectionBinding } | { ok: false; error: string } {
  if (input === null || input === undefined) {
    return { ok: false, error: "Binding absent" };
  }
  if (!isRecord(input)) return { ok: false, error: "Binding invalide" };
  const ownership = input.ownership === "owner" ? "owner" : "shared";
  if (
    input.ownership !== undefined &&
    input.ownership !== "shared" &&
    input.ownership !== "owner"
  ) {
    return { ok: false, error: "Politique de propriété invalide" };
  }
  if (!Array.isArray(input.fiches) || input.fiches.length === 0) {
    return { ok: false, error: "Au moins un modèle de fiches est requis" };
  }
  const fiches: LinkFicheCollectionTarget[] = [];
  const keys = new Set<string>();
  for (const entry of input.fiches) {
    if (!isRecord(entry)) return { ok: false, error: "Modèle de fiches invalide" };
    const modelId = typeof entry.modelId === "string" ? entry.modelId.trim() : "";
    const ficheKey = typeof entry.ficheKey === "string" ? entry.ficheKey.trim() : "";
    const label = typeof entry.label === "string" ? entry.label.trim() : "";
    if (modelId === "" || ficheKey === "" || label === "") {
      return { ok: false, error: "modelId, ficheKey et label sont requis" };
    }
    if (keys.has(ficheKey)) return { ok: false, error: `Modèle de fiches dupliqué : ${ficheKey}` };
    keys.add(ficheKey);
    if (!Array.isArray(entry.fields)) return { ok: false, error: "Champs du binding invalides" };
    const fields = entry.fields.map(parseField);
    if (fields.some((field) => field === null)) {
      return { ok: false, error: "Champ de formulaire invalide" };
    }
    const parsedFields = fields.filter((field): field is TemplateFormField => field !== null);
    if (parsedFields.length === 0) {
      return { ok: false, error: "Au moins un champ exposé est requis" };
    }
    const fieldNames = new Set<string>();
    for (const field of parsedFields) {
      if (fieldNames.has(field.name)) {
        return { ok: false, error: `Champ dupliqué : ${field.name}` };
      }
      fieldNames.add(field.name);
    }
    fiches.push({
      modelId,
      ficheKey,
      label,
      fields: parsedFields,
      ...(typeof entry.status === "string" ? { status: entry.status } : {}),
    });
  }
  return { ok: true, value: { fiches, ownership } };
}
