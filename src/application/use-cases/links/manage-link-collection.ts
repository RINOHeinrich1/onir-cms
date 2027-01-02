import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import {
  type LinkFicheCollectionBinding,
  parseLinkFicheCollectionBinding,
} from "@/domain/fiche-collection-binding";

export type LinkCollectionDependencies = {
  links: ChatLinkRepository;
  ficheCollectes: FicheCollecteRepository;
};

export async function getLinkCollectionBinding(
  deps: LinkCollectionDependencies,
  actor: Actor,
  linkId: string,
): Promise<LinkFicheCollectionBinding | null> {
  assertCan(actor, "links:list");
  const link = await deps.links.findById(organizationOf(actor), linkId);
  if (link === null) throw new NotFoundError("Lien introuvable");
  return link.collectionBinding ?? null;
}

export async function listLinkCollectionModels(
  deps: Pick<LinkCollectionDependencies, "ficheCollectes">,
  actor: Actor,
) {
  assertCan(actor, "fiches_collecte:list");
  return deps.ficheCollectes.list(organizationOf(actor));
}

export async function updateLinkCollectionBinding(
  deps: LinkCollectionDependencies,
  actor: Actor,
  linkId: string,
  input: unknown,
): Promise<LinkFicheCollectionBinding | null> {
  assertCan(actor, "links:update");
  const organizationId = organizationOf(actor);
  const link = await deps.links.findById(organizationId, linkId);
  if (link === null) throw new NotFoundError("Lien introuvable");
  if (input === null) {
    if (deps.links.updateCollectionBinding === undefined)
      throw new Error("Repository sans binding de collecte");
    await deps.links.updateCollectionBinding(organizationId, linkId, null);
    return null;
  }
  const parsed = parseLinkFicheCollectionBinding(input);
  if (!parsed.ok) throw new ValidationError(parsed.error);
  for (const target of parsed.value.fiches) {
    const model = await deps.ficheCollectes.findById(organizationId, target.modelId);
    if (model === null) throw new ValidationError("Modèle de fiches introuvable");
    if (model.key !== target.ficheKey) {
      throw new ValidationError("Clé de fiche incohérente avec le modèle");
    }
    const modelFields = new Map(model.fields.map((field) => [field.name, field]));
    for (const field of target.fields) {
      const source = modelFields.get(field.name);
      if (source === undefined) {
        throw new ValidationError(`Champ inconnu dans le modèle : ${field.name}`);
      }
      if (source.type !== field.type) {
        throw new ValidationError(`Type de champ incohérent : ${field.name}`);
      }
    }
    const modelOwnership = model.ownershipPolicy ?? "shared";
    if (modelOwnership !== parsed.value.ownership) {
      throw new ValidationError(
        "La politique de propriété doit correspondre à celle du modèle de fiches",
      );
    }
  }
  if (deps.links.updateCollectionBinding === undefined)
    throw new Error("Repository sans binding de collecte");
  await deps.links.updateCollectionBinding(organizationId, linkId, parsed.value);
  return parsed.value;
}
