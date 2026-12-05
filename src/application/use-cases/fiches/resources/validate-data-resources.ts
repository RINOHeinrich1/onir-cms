import { ValidationError } from "@/application/errors";
import { isExternalSourceUrl } from "@/domain/conversation-sources";
import {
  dataFileConstraints,
  dataFileValues,
  fileUploadConstraintError,
} from "@/domain/data-file-constraints";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { ficheResourceForField } from "@/domain/fiche-resource";

export type DataResourceMetadataReader = (
  key: string,
  legacy: boolean,
) => Promise<{ mime: string; sizeBytes: number } | null>;
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Valide les nouvelles références à partir de métadonnées serveur, jamais de données client.
 * Les références historiques inchangées et les URL externes restent lisibles ; une URL
 * externe n'est pas un fichier importé et son MIME/taille ne peuvent être attestés ici.
 */
export async function validateDataResources(
  definition: TemplateDefinition,
  data: Record<string, unknown>,
  organizationId: string,
  readMetadata: DataResourceMetadataReader | undefined,
  previous: Record<string, unknown> = {},
): Promise<void> {
  for (const field of definition.fields) {
    const value = data[field.name];
    const old = previous[field.name];
    if (field.type === "file") {
      const constraints = dataFileConstraints(field, definition.key === "photos");
      const values = dataFileValues(value);
      if (values.length > constraints.maxFiles)
        throw new ValidationError(
          `« ${field.label} » : ${constraints.maxFiles} fichier(s) maximum`,
        );
      const previousValues = dataFileValues(old);
      for (const raw of values) {
        const resource = ficheResourceForField(raw, organizationId, field.type);
        // Préserver les valeurs historiques non résolubles sans accepter de nouvelles clés arbitraires.
        if (resource === null) {
          if (previousValues.includes(raw) || isExternalSourceUrl(raw)) continue;
          throw new ValidationError(`« ${field.label} » : référence de fichier invalide`);
        }
        if (previousValues.includes(raw)) continue;
        const metadata = await readMetadata?.(resource.key, resource.legacy);
        if (metadata == null || metadata.mime !== resource.mime)
          throw new ValidationError(`« ${field.label} » : fichier introuvable ou invalide`);
        const error = fileUploadConstraintError(
          constraints,
          metadata.mime,
          metadata.sizeBytes,
          resource.customExtension,
        );
        if (error !== null) throw new ValidationError(`« ${field.label} » : ${error}`);
      }
    } else if (field.type === "fiche" || field.type === "tableau_de_fiches") {
      const child = definition.subFiches?.find((entry) => entry.key === field.ficheKey);
      if (child === undefined) continue; // Le validateur de structure a déjà vérifié le schéma.
      if (field.type === "fiche")
        await validateDataResources(
          child,
          record(value),
          organizationId,
          readMetadata,
          record(old),
        );
      else if (Array.isArray(value)) {
        for (const [index, row] of value.entries()) {
          await validateDataResources(
            child,
            record(row),
            organizationId,
            readMetadata,
            record(Array.isArray(old) ? old[index] : undefined),
          );
        }
      }
    }
  }
}
