import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ConflictError, ValidationError } from "@/application/errors";
import type {
  FicheCollecteRepository,
  FicheModelBundleWriter,
  FicheModelImportEntry,
} from "@/application/ports/fiche-collecte-repository";
import { parseRetrieval } from "@/application/use-cases/fiches/retrieval/model-retrieval";
import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  type ExportedFicheModel,
  FICHE_MODEL_BUNDLE_FORMAT,
  FICHE_MODEL_BUNDLE_VERSION,
  type FicheModelBundle,
} from "@/domain/fiche-model-bundle";
import { isSearchFieldType } from "@/domain/search-v2/search-operators";

export type ImportFicheModelDependencies = {
  fiches: Pick<FicheCollecteRepository, "list"> & FicheModelBundleWriter;
};
export type ImportFicheModelResult = {
  dryRun: boolean;
  rootKey: string;
  models: Array<{ key: string; label: string; exists: boolean }>;
  created: FicheCollecte[];
  warnings: string[];
};

const MAX_MODELS = 20;
const MAX_BYTES = 1024 * 1024;

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("Bundle JSON invalide");
  }
  return value as Record<string, unknown>;
}

function parseBundle(value: unknown): FicheModelBundle {
  const raw = object(value);
  if (
    raw.format !== FICHE_MODEL_BUNDLE_FORMAT ||
    raw.formatVersion !== FICHE_MODEL_BUNDLE_VERSION
  ) {
    throw new ValidationError("Format de bundle non supporté");
  }
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > MAX_BYTES)
    throw new ValidationError("Bundle trop volumineux");
  if (!Array.isArray(raw.models) || raw.models.length === 0 || raw.models.length > MAX_MODELS) {
    throw new ValidationError("Nombre de modèles invalide");
  }
  const rootKey = typeof raw.rootKey === "string" ? raw.rootKey : "";
  if (rootKey === "") throw new ValidationError("rootKey manquant");
  return {
    format: FICHE_MODEL_BUNDLE_FORMAT,
    formatVersion: FICHE_MODEL_BUNDLE_VERSION,
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : new Date().toISOString(),
    rootKey,
    models: raw.models.map((entry) => object(entry) as unknown as ExportedFicheModel),
  };
}

function dependencies(input: FicheCollecteInput): string[] {
  return input.fields
    .filter((field) => field.type === "fiche" || field.type === "tableau_de_fiches")
    .map((field) => field.ficheKey)
    .filter((key): key is string => key !== undefined);
}

export async function importFicheModel(
  deps: ImportFicheModelDependencies,
  actor: Actor,
  input: unknown,
  dryRun = false,
): Promise<ImportFicheModelResult> {
  assertCan(actor, "fiches_collecte:create");
  const organizationId = organizationOf(actor);
  const bundle = parseBundle(input);
  const existing = await deps.fiches.list(organizationId);
  const existingKeys = new Set(existing.map((model) => model.key));
  const keys = new Set<string>();
  const validated: Array<{ model: ExportedFicheModel; input: FicheCollecteInput }> = [];
  for (const model of bundle.models) {
    if (typeof model.key !== "string" || keys.has(model.key)) {
      throw new ValidationError("Clés de modèles invalides ou dupliquées");
    }
    keys.add(model.key);
    const result = validateFicheCollecte(model);
    if (!result.ok) throw new ValidationError(result.errors.join(" ; "));
    if (result.value.ownershipPolicy === "owner")
      throw new ValidationError("Import d’un modèle individuel non pris en charge");
    if (result.value.key !== model.key) throw new ValidationError("Clé de modèle non canonique");
    validated.push({ model, input: result.value });
  }
  if (!keys.has(bundle.rootKey)) throw new ValidationError("rootKey absent du bundle");
  for (const { input: model } of validated) {
    for (const key of dependencies(model)) {
      if (!keys.has(key)) throw new ValidationError(`Sous-modèle manquant : ${key}`);
    }
  }
  const byKey = new Map(validated.map((entry) => [entry.input.key, entry]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const entries: FicheModelImportEntry[] = [];
  const warnings: string[] = [];
  function visit(key: string): void {
    if (visiting.has(key)) throw new ValidationError(`Cycle de modèles : ${key}`);
    if (visited.has(key)) return;
    const entry = byKey.get(key);
    if (entry === undefined) throw new ValidationError(`Sous-modèle manquant : ${key}`);
    visiting.add(key);
    for (const child of dependencies(entry.input)) visit(child);
    visiting.delete(key);
    visited.add(key);
    const retrieval = parseRetrieval(entry.model.retrieval);
    // Le défaut historique (indexFields vide) est valide et reste un défaut.
    if (
      entry.model.retrieval !== undefined &&
      retrieval === null &&
      !(
        entry.model.retrieval &&
        ["index", "search", "hybrid"].includes(entry.model.retrieval.mode) &&
        Array.isArray(entry.model.retrieval.indexFields) &&
        entry.model.retrieval.indexFields.length === 0
      )
    )
      throw new ValidationError(`Stratégie de récupération invalide : ${key}`);
    if (
      retrieval?.mode === "search_v2" &&
      retrieval.indexFields.some(
        (indexed) =>
          !entry.input.fields.some(
            (field) => field.name === indexed.name && isSearchFieldType(field.type),
          ),
      )
    ) {
      throw new ValidationError(`Champs Search V2 invalides : ${key}`);
    }
    const scope: unknown = entry.model.defaultScopeMode;
    if (scope !== undefined && scope !== "global" && scope !== "none" && scope !== "restricted")
      throw new ValidationError(`Portée invalide : ${key}`);
    // Un bundle externe ne peut pas transporter les autorisations de l'organisation source.
    const defaultScopeMode = scope === "global" ? "global" : "none";
    if (defaultScopeMode === "none")
      warnings.push(`${key} : aucune autorisation par défaut ; à configurer après import.`);
    entries.push({ input: entry.input, retrieval, defaultScopeMode });
  }
  visit(bundle.rootKey);
  for (const key of keys) visit(key);
  const conflicts = validated.filter(({ model }) => existingKeys.has(model.key));
  const report = validated.map(({ model }) => ({
    key: model.key,
    label: model.label,
    exists: existingKeys.has(model.key),
  }));
  if (dryRun) {
    return { dryRun: true, rootKey: bundle.rootKey, models: report, created: [], warnings };
  }
  if (conflicts.length > 0) {
    throw new ConflictError(
      `Modèle déjà existant : ${conflicts.map(({ model }) => model.key).join(", ")}`,
    );
  }
  const created = await deps.fiches.createBundle(organizationId, entries, actor.id);
  return { dryRun: false, rootKey: bundle.rootKey, models: report, created, warnings };
}
