import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import { defaultModelRetrieval, type FicheRetrievalConfig } from "@/domain/fiche-retrieval";
import { resolveModelRetrieval } from "./model-retrieval";

type LegacyModelKey = "connaissances" | "photos" | "liens";

/** Compatibilité des anciens repositories sans définition de modèle (ADR-0149).
 * Le runtime unifié ne doit pas dépendre de cet adaptateur.
 */
export async function loadLegacyModelRetrieval(
  deps: { ficheCollectes?: Pick<FicheCollecteRepository, "list"> },
  organizationId: string,
  key: LegacyModelKey,
): Promise<FicheRetrievalConfig> {
  if (deps.ficheCollectes !== undefined) {
    const models = await deps.ficheCollectes.list(organizationId);
    const model = models.find((entry) => entry.key === key);
    if (model !== undefined) return resolveModelRetrieval(model);
  }

  // Uniquement en l'absence du modèle : schéma des anciens repositories.
  const field =
    key === "connaissances"
      ? { name: "titre", label: "Titre" }
      : { name: "libelle", label: "Libellé" };
  return defaultModelRetrieval([{ ...field, type: "text" }]);
}
