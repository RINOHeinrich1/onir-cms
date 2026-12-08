import type { TemplateField } from "@/domain/entities/chat-template";

export type TextImportMapping = {
  titleField: string;
  contentField: string;
  titleLabel: string;
  contentLabel: string;
};

/** L'extraction fournit deux textes. Ne pas proposer un modèle exigeant d'autres données. */
export function textImportMappings(fields: readonly TemplateField[]): TextImportMapping[] {
  const text = fields.filter((field) => field.type === "text" || field.type === "textarea");
  const mappings = text.flatMap((title) =>
    text.flatMap((content) => {
      if (title.name === content.name) return [];
      const names = new Set([title.name, content.name]);
      if (
        fields.some(
          (field) => !names.has(field.name) && (field.required || field.requiredIf !== undefined),
        )
      )
        return [];
      return [
        {
          titleField: title.name,
          contentField: content.name,
          titleLabel: title.label,
          contentLabel: content.label,
        },
      ];
    }),
  );
  return mappings.sort(
    (a, b) =>
      Number(b.titleField === "titre" && b.contentField === "contenu") -
      Number(a.titleField === "titre" && a.contentField === "contenu"),
  );
}

export function mapImportedText(
  item: { titre: string; contenu: string },
  mapping: TextImportMapping,
): Record<string, string> {
  return { [mapping.titleField]: item.titre.trim(), [mapping.contentField]: item.contenu.trim() };
}
