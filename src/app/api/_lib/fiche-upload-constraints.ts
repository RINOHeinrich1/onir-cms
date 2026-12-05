import type { Pool } from "pg";
import { ValidationError } from "@/application/errors";
import { resolveUploadConstraints } from "@/application/use-cases/fiches/resources/resolve-upload-constraints";
import { fileUploadConstraintError } from "@/domain/data-file-constraints";
import { customFileExtensionAllowed } from "@/domain/file-formats";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";

/** Adaptateur HTTP commun aux deux points d'import historiques et nouveaux. */
export async function assertFicheUploadConstraints(
  pool: Pool,
  organizationId: string,
  form: FormData,
  mime: string,
  sizeBytes: number,
  customExtension?: string,
): Promise<void> {
  function optional(name: string): string | null {
    const value = form.get(name);
    if (value === null) return null;
    if (typeof value !== "string" || value.trim() === "")
      throw new ValidationError(`Paramètre ${name} invalide`);
    const normalized = value.trim();
    if (
      name !== "fieldPath" &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalized)
    ) {
      throw new ValidationError(`Paramètre ${name} invalide`);
    }
    return normalized;
  }
  const constraints = await resolveUploadConstraints(
    { models: pgFicheCollecteRepository(pool), fiches: pgFicheRepository(pool) },
    organizationId,
    {
      modelId: optional("ficheCollecteId"),
      ficheId: optional("ficheId"),
      fieldPath: optional("fieldPath"),
    },
  );
  if (
    customExtension !== undefined &&
    (constraints === undefined ||
      !customFileExtensionAllowed(customExtension, process.env.ONIR_CUSTOM_FILE_EXTENSIONS ?? ""))
  ) {
    throw new ValidationError(
      "Format personnalisé non autorisé pour cet import lié à un champ ou par la politique de l’instance",
    );
  }
  if (constraints === undefined) return;
  const error = fileUploadConstraintError(constraints, mime, sizeBytes, customExtension);
  if (error !== null) throw new ValidationError(error);
}
