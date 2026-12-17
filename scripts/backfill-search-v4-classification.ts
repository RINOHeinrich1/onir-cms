import {
  classifyUnclassifiedFichesForModel,
  resolveClassificationAiClient,
} from "@/application/use-cases/classification/manage-classification";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { ensureAppSecretsLoaded } from "@/infrastructure/config/app-secrets";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";

async function main(): Promise<void> {
  const organizationId = process.env.ORGANIZATION_ID;
  const modelKey = process.env.MODEL_KEY ?? "demo-ecommerce-produits";
  if (!organizationId) throw new Error("ORGANIZATION_ID requis");
  await ensureAppSecretsLoaded();
  const pool = getPool();
  const model = await pgFicheCollecteRepository(pool).findByKey(organizationId, modelKey);
  if (model === null) throw new Error(`Modèle introuvable: ${modelKey}`);
  if (model.retrieval?.mode !== "search_v4")
    throw new Error(`Le modèle ${modelKey} n'est pas en search_v4`);
  const stats = await classifyUnclassifiedFichesForModel(
    {
      fiches: pgFicheRepository(pool),
      classes: pgClassificationRepository(pool),
      ai: await resolveClassificationAiClient(pgAiClientFactory(pool), organizationId),
    },
    organizationId,
    model.id,
  );
  console.log(JSON.stringify(stats, null, 2));
  process.exit(0);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
