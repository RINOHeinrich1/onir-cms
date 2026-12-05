import { resolveSourcePathUsage, type SourceSchema } from "@/domain/conversation-source-fields";
import {
  type ConversationSource,
  consumeSourceBudget,
  isExternalSourceUrl,
  isNestedSourceType,
  isSourceObject,
  MAX_SOURCE_DEPTH,
  MAX_SOURCE_FIELDS,
  MAX_SOURCE_ROWS,
  MAX_SOURCE_TEXT,
  mapSourceObjects,
  newSourceBudget,
  parseConversationSources,
  parseStoredSourceResource,
  type SourceField,
  type SourceFieldValue,
  type SourceObject,
} from "@/domain/conversation-sources";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { ChatbotDataSource } from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { ficheResourceForField } from "@/domain/fiche-resource";
import { resourcePolicyPath } from "@/domain/source-resource-locator";
import { sourceResourceDigest } from "@/lib/source-resource-digest";

export { sourceResourceDigest } from "@/lib/source-resource-digest";

function projectResource(
  raw: unknown,
  type: TemplateField["type"],
  organizationId: string,
  linkId: string,
  locator: string,
): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_SOURCE_TEXT) return undefined;
  if (isExternalSourceUrl(raw)) return raw;
  const resource = ficheResourceForField(raw, organizationId, type);
  if (resource === null) return undefined;
  const digest = sourceResourceDigest(resource.key);
  // Garder les anciennes références racine photo ; les nouveaux chemins utilisent v2.
  if (resource.legacy && !locator.includes(".") && !locator.includes("["))
    return `onir-resource:${linkId}:${digest}`;
  return resourcePolicyPath(locator) === null
    ? undefined
    : `onir-resource-v2:${linkId}:${digest}:${locator}${resource.customExtension === undefined ? "" : `:${resource.customExtension}`}`;
}

function projectValue(
  field: TemplateField,
  raw: unknown,
  organizationId: string,
  linkId: string,
  locator: string,
): SourceFieldValue | undefined {
  if (field.type === "fiche" || field.type === "tableau_de_fiches") return undefined;
  if (field.type === "image" || field.type === "file" || field.type === "url") {
    if (Array.isArray(raw)) {
      const values = raw
        .slice(0, 50)
        .flatMap(
          (item) => projectResource(item, field.type, organizationId, linkId, locator) ?? [],
        );
      return values.length === 0 ? undefined : values;
    }
    return projectResource(raw, field.type, organizationId, linkId, locator);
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

function resourceMime(value: unknown, organizationId: string, type: string): string | undefined {
  const values = Array.isArray(value) ? value : [value];
  const mimes = values.map((entry) => ficheResourceForField(entry, organizationId, type)?.mime);
  const first = mimes[0];
  return first !== undefined && mimes.every((mime) => mime === first) ? first : undefined;
}

/** Projection déclarative : aucun branchement sur la clé du modèle. */
export function projectConversationSource(
  fiche: Fiche,
  model: FicheCollecte,
  linkId: string,
  options?: { models: readonly SourceSchema[]; policy: ChatbotDataSource },
): ConversationSource {
  const byKey = new Map(options?.models.map((entry) => [entry.key, entry]));
  // Un modèle plat ou non migré conserve le contexte v1, y compris les textes longs.
  const nestedEnabled =
    options !== undefined &&
    model.fields.some((field) => isNestedSourceType(field.type)) &&
    Object.keys(options.policy.fieldUsage ?? {}).some(
      (path) => path.includes(".") && resolveSourcePathUsage(options.policy, path) !== "excluded",
    );
  const budget = nestedEnabled ? newSourceBudget() : { nodes: Infinity, chars: Infinity };
  function projectFields(
    schema: SourceSchema,
    data: Record<string, unknown>,
    prefix: string,
    location: string,
    ancestors: string[],
    depth: number,
  ): SourceField[] {
    const fields: SourceField[] = [];
    for (const field of nestedEnabled ? schema.fields.slice(0, MAX_SOURCE_FIELDS) : schema.fields) {
      if (budget.nodes <= 0 || budget.chars <= 0) break;
      const path = prefix === "" ? field.name : `${prefix}.${field.name}`;
      const locator = location === "" ? field.name : `${location}.${field.name}`;
      if (options !== undefined && resolveSourcePathUsage(options.policy, path) === "excluded")
        continue;
      if (!Object.hasOwn(data, field.name)) continue;
      const raw = data[field.name];
      const metadata = {
        key: field.name,
        label: field.label,
        type: field.type,
        ...(field.unit === undefined ? {} : { unit: field.unit }),
      };
      let value: SourceFieldValue | undefined;
      let mime: string | undefined;
      if (isNestedSourceType(field.type)) {
        // Pas d'instance enfant : le locator conserve la position originale des lignes.
        if (
          !nestedEnabled ||
          options === undefined ||
          depth >= MAX_SOURCE_DEPTH ||
          path.length > 120
        )
          continue;
        const child = field.ficheKey === undefined ? undefined : byKey.get(field.ficheKey);
        if (child === undefined || ancestors.includes(child.key)) continue;
        if (!consumeSourceBudget(budget, metadata)) continue;
        const projectRow = (row: unknown, rowIndex?: number): SourceObject | null => {
          if (row === null || typeof row !== "object" || Array.isArray(row)) return null;
          const object = { modelKey: child.key, label: child.label };
          if (!consumeSourceBudget(budget, object)) return null;
          const children = projectFields(
            child,
            row as Record<string, unknown>,
            path,
            rowIndex === undefined ? locator : `${locator}[${rowIndex}]`,
            [...ancestors, child.key],
            depth + 1,
          );
          return children.length === 0 ? null : { ...object, fields: children };
        };
        if (field.type === "fiche") value = projectRow(raw) ?? undefined;
        else if (Array.isArray(raw)) {
          const rows = raw
            .slice(0, MAX_SOURCE_ROWS)
            .flatMap((row, index) => projectRow(row, index) ?? []);
          if (rows.length > 0) value = rows;
        }
      } else {
        value = projectValue(field, raw, fiche.organizationId, linkId, locator);
        mime =
          field.type === "file" || field.type === "image"
            ? resourceMime(raw, fiche.organizationId, field.type)
            : undefined;
        if (
          nestedEnabled &&
          value !== undefined &&
          !consumeSourceBudget(budget, {
            ...metadata,
            value,
            ...(mime === undefined ? {} : { mime }),
          })
        )
          continue;
      }
      if (value !== undefined)
        fields.push({ ...metadata, value, ...(mime === undefined ? {} : { mime }) });
    }
    return fields;
  }
  const root = { id: fiche.id, modelKey: model.key, label: model.label };
  consumeSourceBudget(budget, root);
  const projected = { ...root, fields: projectFields(model, fiche.data, "", "", [model.key], 0) };
  // Même validation pour le contexte et la restitution ; aucun champ brut hors schéma.
  return nestedEnabled
    ? (parseConversationSources([projected])[0] ?? { ...root, fields: [] })
    : projected;
}

/** Le parent et chaque descendant doivent être autorisés ; les lignes restent groupées. */
export function publicConversationSource(
  source: ConversationSource,
  policy: ChatbotDataSource,
): ConversationSource | null {
  function filterFields(fields: SourceField[], prefix: string): SourceField[] {
    return fields.flatMap((field) => {
      const path = prefix === "" ? field.key : `${prefix}.${field.key}`;
      if (resolveSourcePathUsage(policy, path) !== "context_and_source") return [];
      if (!isNestedSourceType(field.type)) return [field];
      const value = mapSourceObjects(field.value, (object) => {
        const children = filterFields(object.fields, path);
        return children.length === 0 ? null : { ...object, fields: children };
      });
      return value === undefined ? [] : [{ ...field, value }];
    });
  }
  const fields = filterFields(source.fields, "");
  // Le parseur applique les limites historiques aux sources plates, v2 aux compositions.
  return parseConversationSources([{ ...source, fields }])[0] ?? null;
}

/** Chemins effectivement projetés, indépendamment du nombre de lignes. */
export function conversationSourcePaths(source: ConversationSource | null): string[] {
  const paths = new Set<string>();
  function visit(fields: SourceField[], prefix: string) {
    for (const field of fields) {
      const path = prefix === "" ? field.key : `${prefix}.${field.key}`;
      paths.add(path);
      if (isSourceObject(field.value)) visit(field.value.fields, path);
      else if (Array.isArray(field.value)) {
        for (const row of field.value) if (isSourceObject(row)) visit(row.fields, path);
      }
    }
  }
  if (source !== null) visit(source.fields, "");
  return [...paths];
}

/** Les références techniques ne font pas partie du prompt. Les métadonnées oui. */
export function conversationSourceContext(
  source: ConversationSource,
  publicFields: readonly string[],
): string {
  const describe = (value: string) => {
    const resource = parseStoredSourceResource(value);
    if (resource === null) return value;
    return `Ressource référencée, disponibilité à vérifier, contenu binaire non inspecté${resource.extension === undefined ? "" : `, extension déclarée .${resource.extension} (non attestée)`}`;
  };
  function describeFields(fields: SourceField[], prefix: string): unknown[] {
    return fields.map((field) => {
      const path = prefix === "" ? field.key : `${prefix}.${field.key}`;
      const describeObject = (object: SourceObject) => ({
        ...object,
        fields: describeFields(object.fields, path),
      });
      const value = isSourceObject(field.value)
        ? describeObject(field.value)
        : Array.isArray(field.value)
          ? field.value.map((entry) =>
              typeof entry === "string" ? describe(entry) : describeObject(entry),
            )
          : typeof field.value === "string"
            ? describe(field.value)
            : field.value;
      return { ...field, restituable: publicFields.includes(path), value };
    });
  }
  return `## ${source.label}\n${JSON.stringify(describeFields(source.fields, ""))}`;
}
