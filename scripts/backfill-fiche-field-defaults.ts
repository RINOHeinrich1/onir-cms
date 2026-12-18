import { applyFicheFieldDefaults } from "@/application/use-cases/fiche/fiche-field-defaults";
import { ficheToDefinitionSnapshot } from "@/domain/entities/fiche-collecte";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFieldDefaultRepository } from "@/infrastructure/db/field-default-repository";
import { getPool } from "@/infrastructure/db/pool";

async function main(): Promise<void> {
  const organizationId = process.env.ORGANIZATION_ID;
  const modelKey = process.env.MODEL_KEY;
  const dryRun = process.env.DRY_RUN === "true";
  if (!organizationId || !modelKey) throw new Error("ORGANIZATION_ID et MODEL_KEY requis");
  const pool = getPool();
  const model = await pgFicheCollecteRepository(pool).findByKey(organizationId, modelKey);
  if (model === null) throw new Error(`Modèle introuvable : ${modelKey}`);
  const definition = {
    systemPrompt: "",
    ...ficheToDefinitionSnapshot(model),
  } as import("@/domain/entities/chat-template").TemplateDefinition;
  const fiches = await pgFicheRepository(pool).list(organizationId, "toutes");
  const target = fiches.filter((fiche) => fiche.ficheCollecteId === model.id);
  const repo = pgFieldDefaultRepository(pool);
  let updated = 0;
  for (const fiche of target) {
    const result = await applyFicheFieldDefaults({
      definition,
      data: fiche.data,
      mode: "create",
      organizationId,
      ficheCollecteId: model.id,
      repository: repo,
    });
    if (result.applied.length === 0) continue;
    updated++;
    if (dryRun) {
      console.log(
        "DRY",
        fiche.id,
        result.applied.map((entry) => entry.field),
      );
      continue;
    }
    await pgFicheRepository(pool).update(organizationId, fiche.id, { data: result.data });
    for (const entry of result.applied) {
      await repo.recordAudit({
        organizationId,
        ficheId: fiche.id,
        fieldName: entry.field,
        policyKind: entry.policyKind,
        policyValue: entry.value,
      });
    }
  }
  console.log(JSON.stringify({ model: modelKey, total: target.length, updated, dryRun }, null, 2));
  process.exit(0);
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
