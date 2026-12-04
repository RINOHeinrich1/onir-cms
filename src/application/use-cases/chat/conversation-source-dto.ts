import {
  type ConversationSource,
  isExternalSourceUrl,
  parseStoredSourceResource,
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
      const fields = source.fields.flatMap((field) => {
        if (field.type !== "image" && field.type !== "file" && field.type !== "url") return [field];
        const resolve = (value: string): string | undefined => {
          if (isExternalSourceUrl(value)) return value;
          const resource = parseStoredSourceResource(value);
          if (resource === null || organizationId === undefined || field.type === "url")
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
          const values = field.value.flatMap((value) => resolve(value) ?? []);
          return values.length === 0 ? [] : [{ ...field, value: values }];
        }
        if (typeof field.value !== "string") return [];
        const value = resolve(field.value);
        return value === undefined ? [] : [{ ...field, value }];
      });
      if (fields.length > 0) sources.push({ ...source, fields });
    }
  }
  return { blocks: visibleBlocks, ...(sources.length > 0 ? { sources } : {}) };
}
