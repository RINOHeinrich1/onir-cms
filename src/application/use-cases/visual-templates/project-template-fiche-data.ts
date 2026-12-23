import { ficheAccessFor } from "@/application/fiche-access-context";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { TemplateFicheReader } from "@/application/ports/template-fiche-data-repository";
import type { TemplateDataContract } from "@/domain/data-contracts";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { compileTemplateFicheConditions } from "@/domain/template-fiche-conditions";
import type { TemplateFicheBinding } from "@/domain/template-fiche-data";
import {
  compileFicheMapping,
  type FicheResourceProjection,
  projectFicheMapping,
  TemplateFicheError,
} from "@/domain/template-fiche-mapping";
/** B1 : projection serveur. Appel exclusivement après autorisation et résolution effective B2. */
export async function projectTemplateFicheData(
  deps: {
    models: Pick<FicheCollecteRepository, "findById">;
    reader: TemplateFicheReader;
    resolveResource?: FicheResourceProjection;
  },
  input: {
    organizationId: string;
    linkId: string;
    templateVersionId: string;
    surface: "page" | "widget";
    contract: TemplateDataContract;
    binding: Extract<
      TemplateFicheBinding,
      {
        mode: "fiche_model";
      }
    >;
  },
) {
  const { binding, contract } = input;
  if (
    binding.organizationId !== input.organizationId ||
    binding.templateVersionId !== input.templateVersionId ||
    binding.contractKey !== contract.key ||
    (binding.linkId !== null &&
      (binding.linkId !== input.linkId || binding.surface !== input.surface))
  )
    throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Binding hors périmètre");
  const root = await deps.models.findById(input.organizationId, binding.modelId);
  if (!root || root.id !== binding.modelId || root.organizationId !== input.organizationId)
    throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Modèle hors périmètre");
  if (root.ownershipPolicy === "owner") {
    const access = ficheAccessFor(input.organizationId);
    if (
      access?.kind !== "backoffice" &&
      (access?.kind !== "registered" || access.linkId !== input.linkId)
    )
      throw new TemplateFicheError(
        "DATA_UNAUTHORIZED",
        "$",
        "Session d’utilisateur inscrit requise",
      );
  }
  // Collecte bornée des IDs déclarés. Aucun chargement de l'ensemble des modèles.
  const models = new Map<string, FicheCollecte>([[root.id, root]]);
  const ids = new Set<string>();
  let visited = 0;
  function scan(value: unknown, depth: number) {
    if (++visited > 3000 || depth > 16)
      throw new TemplateFicheError("DATA_LIMIT", "$", "Mapping trop complexe");
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const obj = value as Record<string, unknown>;
    if (typeof obj.modelId === "string" && (obj.kind === "object" || obj.kind === "array")) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(obj.modelId))
        throw new TemplateFicheError("DATA_CONTRACT_INVALID", "$", "ID de sous-modèle invalide");
      ids.add(obj.modelId);
      if (ids.size > 32) throw new TemplateFicheError("DATA_LIMIT", "$", "Trop de sous-modèles");
    }
    for (const child of Object.values(obj)) scan(child, depth + 1);
  }
  scan(binding.mapping, 0);
  for (const id of ids) {
    if (models.has(id)) continue;
    const model = await deps.models.findById(input.organizationId, id);
    if (!model || model.id !== id || model.organizationId !== input.organizationId)
      throw new TemplateFicheError("DATA_UNAUTHORIZED", "$", "Sous-modèle hors périmètre");
    if (model.ownershipPolicy === "owner")
      throw new TemplateFicheError(
        "DATA_UNAUTHORIZED",
        "$",
        "Modèle individuel imbriqué non pris en charge",
      );
    models.set(id, model);
  }
  const compiled = compileFicheMapping({
    contract,
    root,
    modelVersion: binding.modelVersion,
    models: [...models.values()],
    mapping: binding.mapping,
    maxRows: binding.maxRows,
  });
  let conditions: ReturnType<typeof compileTemplateFicheConditions>;
  try {
    conditions = compileTemplateFicheConditions(root, binding.conditions);
  } catch (error) {
    throw new TemplateFicheError(
      "DATA_CONTRACT_INVALID",
      "$",
      error instanceof Error ? error.message : "Conditions invalides",
    );
  }
  const rows = await deps.reader.list({
    organizationId: input.organizationId,
    linkId: input.linkId,
    modelId: root.id,
    modelVersion: root.version,
    limit: compiled.maxRows + 1,
    conditions,
  });
  return projectFicheMapping(compiled, rows, deps.resolveResource);
}
