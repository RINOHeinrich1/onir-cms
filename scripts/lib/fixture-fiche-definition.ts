import type { Pool } from "pg";
import { resolveModelDefinition } from "../../src/application/use-cases/fiche/manage-fiches";
import { withSystemTimestampFields } from "../../src/domain/field-defaults";
import { pgFicheCollecteRepository } from "../../src/infrastructure/db/fiche-collecte-repository";

/** Les fixtures doivent générer le même snapshot qu'une fiche native. */
export async function fixtureFicheDefinition(pool: Pool, organizationId: string, modelId: string) {
  const models = pgFicheCollecteRepository(pool, { bypassCache: true });
  const model = await models.findById(organizationId, modelId);
  if (model === null || model.organizationId !== organizationId) {
    throw new Error("Modèle de recette introuvable");
  }
  return withSystemTimestampFields(await resolveModelDefinition(models, organizationId, model));
}
