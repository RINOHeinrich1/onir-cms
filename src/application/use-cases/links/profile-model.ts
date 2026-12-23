import { ValidationError } from "@/application/errors";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";

/** Valide la sélection d'un modèle de fiche servant de profil à une application (ADR-0180). */
export async function resolveProfileModelId(
  deps: {
    links?: ChatLinkRepository;
    fiches?: FicheCollecteRepository;
  },
  organizationId: string,
  raw: unknown,
  excludeLinkId?: string,
): Promise<string | null> {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") throw new ValidationError("Modèle de profil invalide");
  const modelId = raw.trim();
  if (modelId === "") return null;
  if (deps.fiches !== undefined) {
    const model = await deps.fiches.findById(organizationId, modelId);
    if (model === null) throw new ValidationError("Modèle de profil introuvable");
    if (model.ownershipPolicy === "owner")
      throw new ValidationError("Un modèle de données individuelles ne peut pas servir de profil");
  }
  if (deps.links !== undefined) {
    const links = await deps.links.list(organizationId);
    const alreadyUsed = links.find(
      (link) => link.profileModelId === modelId && link.id !== excludeLinkId,
    );
    if (alreadyUsed !== undefined) {
      throw new ValidationError(
        "Ce modèle de fiches est déjà utilisé comme modèle de profil par une autre application",
      );
    }
  }
  return modelId;
}
