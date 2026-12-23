import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import {
  type ExportedFicheModel,
  exportedModel,
  FICHE_MODEL_BUNDLE_FORMAT,
  FICHE_MODEL_BUNDLE_VERSION,
  type FicheModelBundle,
} from "@/domain/fiche-model-bundle";

export type ExportFicheModelDependencies = {
  fiches: Pick<FicheCollecteRepository, "list" | "findById">;
};

function dependencies(input: FicheCollecteInput): string[] {
  return input.fields
    .filter((field) => field.type === "fiche" || field.type === "tableau_de_fiches")
    .map((field) => field.ficheKey)
    .filter((key): key is string => key !== undefined);
}

export async function exportFicheModel(
  deps: ExportFicheModelDependencies,
  actor: Actor,
  id: string,
): Promise<FicheModelBundle> {
  assertCan(actor, "fiches_collecte:read");
  const organizationId = organizationOf(actor);
  const root = await deps.fiches.findById(organizationId, id);
  if (root === null) throw new NotFoundError("Modèle de fiches introuvable");
  const all = await deps.fiches.list(organizationId);
  const byKey = new Map(all.map((model) => [model.key, model]));
  const ordered: ExportedFicheModel[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();
  const warnings: string[] = [];
  const visit = (model: FicheCollecte): void => {
    if (visiting.has(model.key)) throw new ValidationError(`Cycle de modèles : ${model.key}`);
    if (seen.has(model.key)) return;
    if (seen.size + visiting.size >= 20)
      throw new ValidationError("Trop de modèles dans le bundle");
    visiting.add(model.key);
    for (const key of dependencies(model)) {
      const child = byKey.get(key);
      if (child === undefined) throw new ValidationError(`Sous-modèle manquant : ${key}`);
      visit(child);
    }
    visiting.delete(model.key);
    seen.add(model.key);
    if (model.scopeMode === "restricted" || model.defaultScopeMode === "restricted")
      warnings.push(`${model.key} : portée restreinte non portable, exportée en none.`);
    if (model.ownershipPolicy === "owner")
      throw new ValidationError("Export d’un modèle individuel non pris en charge");
    ordered.push(exportedModel(model));
  };
  visit(root);
  if (ordered.length === 0) throw new ValidationError("Modèle exportable introuvable");
  return {
    format: FICHE_MODEL_BUNDLE_FORMAT,
    formatVersion: FICHE_MODEL_BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    rootKey: root.key,
    models: ordered,
    ...(warnings.length ? { warnings } : {}),
  };
}
