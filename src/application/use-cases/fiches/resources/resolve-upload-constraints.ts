import { NotFoundError, ValidationError } from "@/application/errors";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import { dataFileConstraints } from "@/domain/data-file-constraints";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { FileFieldConstraints } from "@/domain/file-field-constraints";

/** Résout un champ par chemin de schéma (sans indice de ligne), dans le tenant courant.
 * Les imports non liés à un champ restent possibles comme staging ; la sauvegarde vérifie les références.
 */
export async function resolveUploadConstraints(
  deps: { models: FicheCollecteRepository; fiches: FicheRepository },
  organizationId: string,
  input: { modelId: string | null; ficheId: string | null; fieldPath: string | null },
): Promise<FileFieldConstraints | undefined> {
  const { modelId, ficheId, fieldPath } = input;
  if (modelId === null && ficheId === null && fieldPath === null) return undefined;
  if (fieldPath === null || (modelId === null) === (ficheId === null))
    throw new ValidationError("Modèle ou fiche et champ obligatoires pour un import lié");
  const parts = fieldPath.split(".");
  if (parts.length > 4 || parts.some((part) => !/^[a-zA-Z0-9_-]{1,80}$/.test(part)))
    throw new ValidationError("Chemin de champ invalide");
  type Schema = { key: string; fields: TemplateField[]; subFiches?: Schema[] };
  const existing = ficheId === null ? null : await deps.fiches.findById(organizationId, ficheId);
  const root: Schema | null =
    ficheId !== null
      ? (existing?.definition ?? null)
      : await deps.models.findById(organizationId, modelId ?? "");
  if (root === null) throw new NotFoundError("Fiche ou modèle introuvable");
  let schema = root;
  for (const [index, part] of parts.entries()) {
    const field = schema.fields.find((entry) => entry.name === part);
    if (field === undefined) throw new ValidationError("Champ fichier introuvable");
    if (index === parts.length - 1) {
      if (field.type !== "file") throw new ValidationError("Ce champ n'accepte pas de fichier");
      return dataFileConstraints(field, schema.key === "photos");
    }
    if (
      (field.type !== "fiche" && field.type !== "tableau_de_fiches") ||
      field.ficheKey === undefined
    )
      throw new ValidationError("Chemin de sous-fiche invalide");
    const child: Schema | null =
      ficheId !== null
        ? (schema.subFiches?.find((entry) => entry.key === field.ficheKey) ?? null)
        : await deps.models.findByKey(organizationId, field.ficheKey);
    if (child === null) throw new ValidationError("Sous-fiche introuvable");
    schema = child;
  }
  throw new ValidationError("Champ fichier introuvable");
}
