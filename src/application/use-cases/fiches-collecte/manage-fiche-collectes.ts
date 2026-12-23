import { type Actor, assertCan, organizationOf } from "@/application/actor";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/application/errors";
import type {
  FicheCollecteRepository,
  FicheCollecteVersion,
} from "@/application/ports/fiche-collecte-repository";
import { parseRetrieval } from "@/application/use-cases/fiches/retrieval/model-retrieval";
import type { FicheDefinition } from "@/domain/entities/chatbot-config";
import {
  type FicheCollecte,
  type FicheCollecteInput,
  validateFicheCollecte,
} from "@/domain/entities/fiche-collecte";
import { type FicheRetrievalConfig, isIndexableFicheField } from "@/domain/fiche-retrieval";
import { isSearchFieldType } from "@/domain/search-v2/search-operators";

export type ManageFicheCollectesDependencies = {
  fiches: FicheCollecteRepository;
};

const MAX_FICHE_DEPTH = 3;

function assertFicheGraph(
  fiches: readonly Pick<FicheCollecteInput, "key" | "label" | "fields" | "ownershipPolicy">[],
): void {
  const byKey = new Map(fiches.map((fiche) => [fiche.key, fiche]));
  for (const fiche of fiches) {
    for (const field of fiche.fields) {
      if (field.type !== "fiche" && field.type !== "tableau_de_fiches") continue;
      if (field.ficheKey === undefined || !byKey.has(field.ficheKey)) {
        throw new ValidationError(
          `Fiche « ${fiche.label} » : sous-fiche introuvable (${field.ficheKey ?? "vide"})`,
        );
      }
      if (field.ficheKey !== undefined && byKey.get(field.ficheKey)?.ownershipPolicy === "owner")
        throw new ValidationError("Un modèle individuel doit rester un modèle racine");
    }
  }
  const visit = (key: string, path: readonly string[], depth: number): void => {
    if (depth > MAX_FICHE_DEPTH) {
      throw new ValidationError(
        `Profondeur de sous-fiches trop grande (${MAX_FICHE_DEPTH} maximum)`,
      );
    }
    if (path.includes(key)) {
      throw new ValidationError(`Cycle de sous-fiches détecté : ${[...path, key].join(" → ")}`);
    }
    const fiche = byKey.get(key);
    if (fiche === undefined) return;
    for (const field of fiche.fields) {
      if (field.type === "fiche" || field.type === "tableau_de_fiches") {
        if (field.ficheKey !== undefined) visit(field.ficheKey, [...path, key], depth + 1);
      }
    }
  };
  for (const fiche of fiches) visit(fiche.key, [], 0);
}

export async function listFicheCollectes(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
): Promise<FicheCollecte[]> {
  assertCan(actor, "fiches_collecte:list");
  return deps.fiches.list(organizationOf(actor));
}

export async function getFicheCollecte(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
  id: string,
): Promise<FicheCollecte> {
  assertCan(actor, "fiches_collecte:read");
  const fiche = await deps.fiches.findById(organizationOf(actor), id);
  if (fiche === null) throw new NotFoundError("Fiche de collecte introuvable");
  return fiche;
}

export async function listFicheCollecteVersions(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
  id: string,
): Promise<FicheCollecteVersion[]> {
  assertCan(actor, "fiches_collecte:read");
  const organizationId = organizationOf(actor);
  const fiche = await deps.fiches.findById(organizationId, id);
  if (fiche === null) throw new NotFoundError("Fiche de collecte introuvable");
  return deps.fiches.listVersions(organizationId, id);
}

function sameFiche(existing: FicheCollecte, input: FicheCollecteInput): boolean {
  return (
    (existing.ownershipPolicy ?? "shared") === (input.ownershipPolicy ?? "shared") &&
    existing.label === input.label &&
    existing.description === input.description &&
    existing.intent === input.intent &&
    existing.instructions === input.instructions &&
    existing.renderTemplate === input.renderTemplate &&
    JSON.stringify(existing.fields) === JSON.stringify(input.fields) &&
    JSON.stringify(existing.statuses) === JSON.stringify(input.statuses)
  );
}

/**
 * Publie les fiches d'un chatbot dans la bibliothèque réutilisable.
 * Les doublons identiques sont ignorés ; une même clé avec un contenu
 * différent reçoit un suffixe plutôt que d'écraser une fiche existante.
 */
async function publishFiche(
  deps: ManageFicheCollectesDependencies,
  organizationId: string,
  fiche: FicheDefinition,
  createdBy: string | null,
  seen: Set<string>,
): Promise<string> {
  if (seen.has(fiche.key)) {
    throw new ValidationError(`Cycle de sous-fiches détecté autour de « ${fiche.label} »`);
  }
  if (fiche.sourceFicheId) {
    const sourceModel = await deps.fiches.findById(organizationId, fiche.sourceFicheId);
    if (sourceModel?.ownershipPolicy === "owner") return sourceModel.key;
  }
  const nextSeen = new Set(seen).add(fiche.key);
  const childKeys = new Map<string, string>();
  for (const child of fiche.subFiches ?? []) {
    childKeys.set(child.key, await publishFiche(deps, organizationId, child, createdBy, nextSeen));
  }
  const fields = fiche.fields.map((field) => {
    if (field.ficheKey === undefined) return field;
    const publishedKey = childKeys.get(field.ficheKey);
    return publishedKey === undefined ? field : { ...field, ficheKey: publishedKey };
  });
  const input: FicheCollecteInput = {
    key: fiche.key,
    label: fiche.label,
    description: fiche.description,
    intent: fiche.intent,
    fields,
    statuses: fiche.statuses ?? [],
    renderTemplate: fiche.renderTemplate,
    instructions: fiche.instructions,
  };
  let key = input.key;
  let suffix = 2;
  for (;;) {
    const existing = await deps.fiches.findByKey(organizationId, key);
    if (existing === null) {
      await deps.fiches.create(organizationId, { ...input, key }, createdBy);
      return key;
    }
    if (sameFiche(existing, input)) return existing.key;
    key = `${input.key}-${suffix}`;
    suffix += 1;
  }
}

export async function publishChatbotFiches(
  deps: ManageFicheCollectesDependencies,
  organizationId: string,
  fiches: readonly FicheDefinition[],
  createdBy: string | null,
): Promise<void> {
  for (const fiche of fiches) {
    await publishFiche(deps, organizationId, fiche, createdBy, new Set());
  }
}

export async function createFicheCollecte(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
  input: unknown,
): Promise<FicheCollecte> {
  assertCan(actor, "fiches_collecte:create");
  const organizationId = organizationOf(actor);
  const validated = validateFicheCollecte(input);
  if (!validated.ok) throw new ValidationError(validated.errors.join(" ; "));
  if (validated.value.ownershipPolicy === "owner" && process.env.ONIR_FICHE_OWNERSHIP !== "true")
    throw new ForbiddenError("Propriété individuelle non activée");
  let key = validated.value.key;
  let suffix = 2;
  while ((await deps.fiches.findByKey(organizationId, key)) !== null) {
    key = `${validated.value.key}-${suffix}`;
    suffix += 1;
  }
  assertFicheGraph([...(await deps.fiches.list(organizationId)), { ...validated.value, key }]);
  return deps.fiches.create(organizationId, { ...validated.value, key }, actor.id);
}

/** Modifie une fiche en créant une nouvelle version immuable. */
export async function updateFicheCollecte(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
  id: string,
  input: unknown,
): Promise<FicheCollecte> {
  assertCan(actor, "fiches_collecte:update");
  const organizationId = organizationOf(actor);
  const current = await deps.fiches.findById(organizationId, id);
  if (current === null) throw new NotFoundError("Fiche de collecte introuvable");
  if (current.locked === true || current.isDefault === true) {
    throw new ForbiddenError("Modèle de fiches système non modifiable");
  }
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  if (
    source.ownershipPolicy !== undefined &&
    source.ownershipPolicy !== (current.ownershipPolicy ?? "shared")
  )
    throw new ValidationError("Politique de propriété immuable : créez un nouveau modèle");
  const validated = validateFicheCollecte({
    ownershipPolicy: current.ownershipPolicy ?? "shared",
    key: "key" in source ? source.key : current.key,
    label: "label" in source ? source.label : current.label,
    description: "description" in source ? source.description : current.description,
    intent: "intent" in source ? source.intent : current.intent,
    fields: "fields" in source ? source.fields : current.fields,
    renderTemplate: "renderTemplate" in source ? source.renderTemplate : current.renderTemplate,
    instructions: "instructions" in source ? source.instructions : current.instructions,
  });
  if (!validated.ok) throw new ValidationError(validated.errors.join(" ; "));
  const homonym = await deps.fiches.findByKey(organizationId, validated.value.key);
  if (homonym !== null && homonym.id !== id) {
    throw new ConflictError(`Clé déjà utilisée : ${validated.value.key}`);
  }
  assertFicheGraph([
    ...(await deps.fiches.list(organizationId)).filter((fiche) => fiche.id !== id),
    validated.value,
  ]);
  const updated = await deps.fiches.updateVersion(organizationId, id, validated.value, actor.id);
  if (updated === null) throw new NotFoundError("Fiche de collecte introuvable");
  return updated;
}

export async function deleteFicheCollecte(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
  id: string,
): Promise<void> {
  assertCan(actor, "fiches_collecte:delete");
  const organizationId = organizationOf(actor);
  const target = await deps.fiches.findById(organizationId, id);
  if (target === null) throw new NotFoundError("Fiche de collecte introuvable");
  if (target.locked === true || target.isDefault === true) {
    throw new ForbiddenError("Modèle de fiches système non supprimable");
  }
  const fiches = await deps.fiches.list(organizationId);
  const usedBy = fiches.find(
    (fiche) =>
      fiche.id !== id &&
      fiche.fields.some(
        (field) =>
          (field.type === "fiche" || field.type === "tableau_de_fiches") &&
          field.ficheKey === target.key,
      ),
  );
  if (usedBy !== undefined) {
    throw new ConflictError(
      `Fiche utilisée par « ${usedBy.label} » : détachez-la avant suppression`,
    );
  }
  const deleted = await deps.fiches.delete(organizationId, id);
  if (!deleted) throw new NotFoundError("Fiche de collecte introuvable");
}

/** Met à jour la stratégie de récupération d'un modèle, y compris verrouillé. */
export async function updateFicheRetrieval(
  deps: ManageFicheCollectesDependencies,
  actor: Actor,
  id: string,
  input: unknown,
): Promise<FicheCollecte> {
  assertCan(actor, "fiches_collecte:update");
  const organizationId = organizationOf(actor);
  const current = await deps.fiches.findById(organizationId, id);
  if (current === null) throw new NotFoundError("Modèle de fiches introuvable");
  const parsed = parseRetrieval(input);
  if (parsed === null) {
    throw new ValidationError("Stratégie de récupération invalide");
  }
  const indexable = new Set(
    current.fields
      .filter((field) =>
        parsed.mode === "search_v2"
          ? isSearchFieldType(field.type)
          : isIndexableFicheField(field.type),
      )
      .map((field) => field.name),
  );
  const unsupported = parsed.indexFields.filter((field) => !indexable.has(field.name));
  if (unsupported.length > 0) {
    throw new ValidationError(
      `Champs d’index inconnus ou non indexables : ${unsupported.map((field) => field.name).join(", ")}`,
    );
  }
  const updated = await deps.fiches.setRetrieval(
    organizationId,
    id,
    parsed as FicheRetrievalConfig,
  );
  if (updated === null) throw new NotFoundError("Modèle de fiches introuvable");
  return updated;
}
