import {
  type ConversationSource,
  isExternalSourceUrl,
  isNestedSourceType,
  mapSourceObjects,
  parseStoredSourceResource,
  type SourceField,
} from "@/domain/conversation-sources";
import type { MessageBlock, TemplateMessageBlock } from "@/domain/tool-blocks";
import { signedSourceResourceUrl } from "@/lib/conversation-source-token";

/** Les références persistées ne sont jamais transmises telles quelles au template. */
export function conversationSourcePayload(
  blocks: readonly MessageBlock[],
  organizationId?: string,
): {
  blocks: TemplateMessageBlock[];
  sources?: ConversationSource[];
} {
  const visibleBlocks: TemplateMessageBlock[] = [];
  const sources: ConversationSource[] = [];
  for (const block of blocks) {
    if (block.type !== "conversation_sources") {
      visibleBlocks.push(block);
      continue;
    }
    for (const source of block.sources) {
      function resolveFields(fields: SourceField[], depth: number): SourceField[] {
        return fields.flatMap((field) => {
          if (isNestedSourceType(field.type)) {
            const value = mapSourceObjects(field.value, (object) => {
              const children = resolveFields(object.fields, depth + 1);
              return children.length === 0 ? null : { ...object, fields: children };
            });
            return value === undefined ? [] : [{ ...field, value }];
          }
          if (field.type !== "image" && field.type !== "file" && field.type !== "url")
            return [field];
          const resolve = (value: string): string | undefined => {
            if (isExternalSourceUrl(value)) return value;
            const resource = parseStoredSourceResource(value);
            // Les jetons v1 ne sont valides que pour les champs racine.
            if (
              depth > 0 ||
              resource === null ||
              organizationId === undefined ||
              field.type === "url"
            )
              return undefined;
            return signedSourceResourceUrl({
              organizationId,
              ...resource,
              sourceId: source.id,
              modelKey: source.modelKey,
              fieldKey: field.key,
            });
          };
          if (Array.isArray(field.value)) {
            const values = field.value.flatMap((value) =>
              typeof value === "string" ? (resolve(value) ?? []) : [],
            );
            return values.length === 0 ? [] : [{ ...field, value: values }];
          }
          if (typeof field.value !== "string") return [];
          const value = resolve(field.value);
          return value === undefined ? [] : [{ ...field, value }];
        });
      }
      const fields = resolveFields(source.fields, 0);
      if (fields.length > 0) sources.push({ ...source, fields });
    }
  }
  return { blocks: visibleBlocks, ...(sources.length > 0 ? { sources } : {}) };
}
