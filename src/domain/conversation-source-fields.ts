import {
  MAX_SOURCE_DEPTH,
  MAX_SOURCE_FIELDS,
  MAX_SOURCE_NODES,
} from "@/domain/conversation-sources";
import type { TemplateField } from "@/domain/entities/chat-template";
import {
  type ChatbotDataSource,
  type FieldUsage,
  resolveFieldUsage,
} from "@/domain/entities/chatbot-information";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

export type SourceSchema = Pick<FicheCollecte, "key" | "label" | "fields">;
export type SourceFieldPath = { path: string; label: string; field: TemplateField; depth: number };

/** Les sous-fiches sont des valeurs composées du parent (ADR 0083), pas des instances liées. */
export function listSourceFieldPaths(
  root: SourceSchema,
  models: readonly SourceSchema[],
): SourceFieldPath[] {
  const byKey = new Map(models.map((model) => [model.key, model]));
  const result: SourceFieldPath[] = [];
  let nestedCount = 0;
  function visit(
    model: SourceSchema,
    prefix: string,
    label: string,
    ancestors: readonly string[],
    depth: number,
  ) {
    for (const field of depth === 0 ? model.fields : model.fields.slice(0, MAX_SOURCE_FIELDS)) {
      if (depth > 0 && nestedCount >= MAX_SOURCE_NODES) return;
      const path = prefix === "" ? field.name : `${prefix}.${field.name}`;
      if (path.length > 120) continue;
      const fullLabel = label === "" ? field.label : `${label} / ${field.label}`;
      result.push({ path, label: fullLabel, field, depth });
      if (depth > 0) nestedCount += 1;
      if (
        (field.type !== "fiche" && field.type !== "tableau_de_fiches") ||
        depth >= MAX_SOURCE_DEPTH
      )
        continue;
      const child = field.ficheKey === undefined ? undefined : byKey.get(field.ficheKey);
      if (child !== undefined && !ancestors.includes(child.key)) {
        visit(child, path, fullLabel, [...ancestors, child.key], depth + 1);
      }
    }
  }
  visit(root, "", "", [root.key], 0);
  return result;
}

/** Un enfant doit être explicitement autorisé ; le parent borne toujours ses droits. */
export function resolveSourcePathUsage(source: ChatbotDataSource, path: string): FieldUsage {
  const segments = path.split(".");
  if (segments.length > 1 && source.fieldUsage === undefined) return "excluded";
  let usage: FieldUsage = "context_and_source";
  for (let length = 1; length <= segments.length; length += 1) {
    const own = resolveFieldUsage(source, segments.slice(0, length).join("."));
    if (own === "excluded") return "excluded";
    if (own === "context") usage = "context";
  }
  return usage;
}
