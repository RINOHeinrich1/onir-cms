import { createHash } from "node:crypto";
import {
  type ConversationSource,
  isExternalSourceUrl,
  MAX_SOURCE_TEXT,
  parseStoredSourceResource,
  type SourceField,
  type SourceFieldValue,
} from "@/domain/conversation-sources";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

/** Seulement les photos du stockage de l'organisation, jamais une clé globale. */
export function scopedSourceStorageKey(raw: unknown, organizationId: string): string | null {
  if (typeof raw !== "string") return null;
  let key = raw;
  if (raw.startsWith("/api/fiches/photo?")) {
    key = new URL(raw, "https://onir.invalid").searchParams.get("key") ?? "";
  }
  const prefix = `orgs/${organizationId}/`;
  return key.startsWith(prefix) &&
    /^[0-9a-f-]{36}\.(?:png|jpe?g|webp|gif|avif)$/i.test(key.slice(prefix.length))
    ? key
    : null;
}

export function sourceResourceDigest(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function projectResource(
  raw: unknown,
  type: TemplateField["type"],
  organizationId: string,
  linkId: string,
): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_SOURCE_TEXT) return undefined;
  if (isExternalSourceUrl(raw)) return raw;
  if (type === "url") return undefined;
  const key = scopedSourceStorageKey(raw, organizationId);
  return key === null ? undefined : `onir-resource:${linkId}:${sourceResourceDigest(key)}`;
}

function projectValue(
  field: TemplateField,
  raw: unknown,
  organizationId: string,
  linkId: string,
): SourceFieldValue | undefined {
  if (field.type === "fiche" || field.type === "tableau_de_fiches") return undefined;
  if (field.type === "image" || field.type === "file" || field.type === "url") {
    if (Array.isArray(raw)) {
      const values = raw
        .slice(0, 50)
        .flatMap((item) => projectResource(item, field.type, organizationId, linkId) ?? []);
      return values.length === 0 ? undefined : values;
    }
    return projectResource(raw, field.type, organizationId, linkId);
  }
  if (field.type === "number") {
    const number =
      typeof raw === "number"
        ? raw
        : typeof raw === "string" && raw.trim() !== ""
          ? Number(raw)
          : NaN;
    return Number.isFinite(number) ? number : undefined;
  }
  if (typeof raw === "string" && raw.trim() !== "") return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "boolean") return raw;
  if (Array.isArray(raw) && field.type === "multi") {
    const values = raw.filter((entry): entry is string => typeof entry === "string").slice(0, 50);
    return values.length === 0 ? undefined : values;
  }
  return undefined;
}

function resourceMime(value: unknown, organizationId: string): string | undefined {
  const key = scopedSourceStorageKey(value, organizationId);
  if (key === null) return undefined;
  const ext = key.split(".").at(-1)?.toLowerCase();
  return ext === "jpg" || ext === "jpeg"
    ? "image/jpeg"
    : ext === undefined
      ? undefined
      : `image/${ext}`;
}

/** Projection déclarative : aucun branchement sur la clé du modèle. */
export function projectConversationSource(
  fiche: Fiche,
  model: FicheCollecte,
  linkId: string,
): ConversationSource {
  const fields: SourceField[] = [];
  for (const field of model.fields) {
    const value = projectValue(field, fiche.data[field.name], fiche.organizationId, linkId);
    if (value === undefined) continue;
    const mime =
      field.type === "file" || field.type === "image"
        ? resourceMime(fiche.data[field.name], fiche.organizationId)
        : undefined;
    fields.push({
      key: field.name,
      label: field.label,
      type: field.type,
      value,
      ...(field.unit === undefined ? {} : { unit: field.unit }),
      ...(mime === undefined ? {} : { mime }),
    });
  }
  return { id: fiche.id, modelKey: model.key, label: model.label, fields };
}

/** Les références techniques ne font pas partie du prompt. Les métadonnées oui. */
export function conversationSourceContext(
  source: ConversationSource,
  publicFields: readonly string[],
): string {
  const describe = (value: string) =>
    parseStoredSourceResource(value) !== null
      ? "Ressource disponible, contenu binaire non inspecté"
      : value;
  const fields = source.fields.map((field) => ({
    ...field,
    restituable: publicFields.includes(field.key),
    value: Array.isArray(field.value)
      ? field.value.map(describe)
      : typeof field.value === "string"
        ? describe(field.value)
        : field.value,
  }));
  return `## ${source.label}\n${JSON.stringify(fields)}`;
}
