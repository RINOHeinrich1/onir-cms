import { isDeepStrictEqual } from "node:util";
import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ConflictError, NotFoundError, ValidationError } from "@/application/errors";
import { withFicheAccess } from "@/application/fiche-access-context";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository, UpdateFicheInput } from "@/application/ports/fiche-repository";
import type { FieldDefaultRepository } from "@/application/ports/field-default-repository";
import { defaultStatusKeyFor } from "@/application/use-cases/fiche/manage-fiche-status";
import {
  type DataResourceMetadataReader,
  validateDataResources,
} from "@/application/use-cases/fiches/resources/validate-data-resources";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import {
  type Fiche,
  type FicheArchiveFilter,
  MANUAL_FICHE_DEFINITION,
  MANUAL_FICHE_KEY,
} from "@/domain/entities/fiche";
import { type FicheCollecte, ficheToDefinitionSnapshot } from "@/domain/entities/fiche-collecte";
import { withSystemTimestampFields } from "@/domain/field-defaults";
import { validateTemplateData } from "@/domain/validate-template-data";
import { applyFicheFieldDefaults } from "./fiche-field-defaults";

export type ManageFichesDependencies = {
  fiches: FicheRepository;
  ficheCollectes?: FicheCollecteRepository;
  readResourceMetadata?: DataResourceMetadataReader;
  fieldDefaults?: FieldDefaultRepository;
};

export type ReadFichesDependencies = {
  fiches: FicheRepository;
};

/** US-FICHE-001 — création manuelle d'une fiche (admin/marketeur). */
export async function createFiche(
  deps: ManageFichesDependencies,
  actor: Actor,
  input: unknown,
): Promise<Fiche> {
  assertCan(actor, "project:write");
  const organizationId = organizationOf(actor);

  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const baseDefinition = await resolveFicheDefinition(deps, organizationId, source);
  const definition = withSystemTimestampFields(baseDefinition);
  const rawData =
    source.data !== null && typeof source.data === "object" && !Array.isArray(source.data)
      ? (source.data as Record<string, unknown>)
      : source;
  const rawCollecteId =
    typeof source.ficheCollecteId === "string" && source.ficheCollecteId.trim() !== ""
      ? source.ficheCollecteId.trim()
      : "";
  const defaulted = await applyFicheFieldDefaults({
    definition,
    data: rawData,
    mode: "create",
    organizationId,
    ficheCollecteId: rawCollecteId,
    ...(deps.fieldDefaults === undefined ? {} : { repository: deps.fieldDefaults }),
  });
  const validated = validateTemplateData(definition, defaulted.data, {}, true);
  if (!validated.ok) {
    throw new ValidationError(validated.errors.join(" ; "));
  }
  await validateDataResources(
    definition,
    validated.value,
    organizationId,
    deps.readResourceMetadata,
  );
  const ficheCollecteId =
    typeof source.ficheCollecteId === "string" && source.ficheCollecteId.trim() !== ""
      ? source.ficheCollecteId.trim()
      : null;
  const model =
    ficheCollecteId !== null && deps.ficheCollectes !== undefined
      ? await deps.ficheCollectes.findById(organizationId, ficheCollecteId)
      : null;
  if (model?.ownershipPolicy === "owner")
    throw new ValidationError("Créez cette fiche depuis une session d’utilisateur inscrit");
  const scopeMode = parseScopeMode(source.scopeMode) ?? model?.defaultScopeMode ?? "inherit";
  const chatLinkIds =
    source.chatLinkIds !== undefined
      ? stringIds(source.chatLinkIds)
      : scopeMode === "restricted"
        ? (model?.defaultChatLinkIds ?? [])
        : [];
  if (scopeMode === "restricted" && chatLinkIds.length === 0) {
    throw new ValidationError("Une fiche restreinte doit cibler au moins un chatbot");
  }

  const draftTemporary = source.draftTemporary === true;
  if (draftTemporary && (scopeMode !== "none" || chatLinkIds.length !== 0)) {
    throw new ValidationError("Une fiche temporaire doit être sans accès chatbot");
  }
  return deps.fiches.create(organizationId, {
    ...(draftTemporary ? { draftTemporary: true } : {}),
    conversationId: null,
    appUserId: typeof source.appUserId === "string" ? source.appUserId : null,
    createdBy: actor.id,
    definition,
    ficheCollecteId,
    ficheKey: definition.key === MANUAL_FICHE_KEY ? MANUAL_FICHE_KEY : definition.key,
    chatLinkIds,
    scopeMode,
    data: validated.value,
    qualificationStatusKey: defaultStatusKeyFor(definition),
  });
}

function stringIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== ""),
    ),
  ];
}

function parseScopeMode(value: unknown): NonNullable<UpdateFicheInput["scopeMode"]> | null {
  return value === "inherit" || value === "global" || value === "restricted" || value === "none"
    ? value
    : null;
}

/** Met à jour une fiche existante (valeurs, portée, chatbots, catégories). */
export async function updateFiche(
  deps: ManageFichesDependencies,
  actor: Actor,
  id: string,
  input: unknown,
): Promise<Fiche> {
  assertCan(actor, "project:write");
  return withFicheAccess(
    { kind: "backoffice", organizationId: organizationOf(actor) },
    async () => {
      const organizationId = organizationOf(actor);
      const existing = await deps.fiches.findById(organizationId, id);
      if (existing === null) throw new NotFoundError("Fiche introuvable");
      const source =
        input !== null && typeof input === "object" && !Array.isArray(input)
          ? (input as Record<string, unknown>)
          : {};
      const patch: UpdateFicheInput = {};
      if (typeof source.archivee === "boolean") patch.archivee = source.archivee;

      if (source.data !== undefined) {
        const rawData =
          source.data !== null && typeof source.data === "object" && !Array.isArray(source.data)
            ? (source.data as Record<string, unknown>)
            : {};
        const definition = await resolveUpdateDefinition(deps, organizationId, existing, patch);
        const defaulted = await applyFicheFieldDefaults({
          definition,
          data: rawData,
          mode: "update",
          organizationId,
          ficheCollecteId: existing.ficheCollecteId ?? "",
          ...(deps.fieldDefaults === undefined ? {} : { repository: deps.fieldDefaults }),
        });
        const validated = validateTemplateData(definition, defaulted.data, {}, true);
        if (!validated.ok) throw new ValidationError(validated.errors.join(" ; "));
        await validateDataResources(
          definition,
          validated.value,
          organizationId,
          deps.readResourceMetadata,
          existing.data,
        );
        patch.data = validated.value;
      }
      if (source.scopeMode !== undefined) {
        const scopeMode = parseScopeMode(source.scopeMode);
        if (scopeMode === null) throw new ValidationError("Portée invalide");
        patch.scopeMode = scopeMode;
      }
      if (source.chatLinkIds !== undefined) patch.chatLinkIds = stringIds(source.chatLinkIds);
      if (patch.scopeMode === "restricted") {
        const linkIds = patch.chatLinkIds ?? existing.chatLinkIds ?? [];
        if (linkIds.length === 0) {
          throw new ValidationError("Une fiche restreinte doit cibler au moins un chatbot");
        }
      }
      const updated = await deps.fiches.update(organizationId, id, patch);
      if (updated === null) throw new NotFoundError("Fiche introuvable");
      return updated;
    },
  );
}

/**
 * Un snapshot historique utilisable reste la référence. Une fiche rattachée
 * sans snapshot ne doit jamais être validée par la fiche de prospection legacy.
 * La reconstruction automatique est limitée aux modèles de première version
 * dont les données existantes correspondent exactement au schéma.
 */
async function resolveUpdateDefinition(
  deps: ManageFichesDependencies,
  organizationId: string,
  existing: Fiche,
  patch: UpdateFicheInput,
): Promise<TemplateDefinition> {
  const modelId = existing.ficheCollecteId ?? null;
  if (existing.definition != null) {
    if (
      modelId !== null &&
      existing.definition.key === MANUAL_FICHE_KEY &&
      existing.definition.sourceFicheId !== modelId
    ) {
      throw new ConflictError(
        "Snapshot de fiche incohérent avec le modèle associé. Réparation requise.",
      );
    }
    return existing.definition;
  }
  if (modelId === null) {
    if (existing.ficheKey != null && existing.ficheKey !== MANUAL_FICHE_KEY) {
      throw new ConflictError(
        "Snapshot de fiche absent et modèle associé introuvable. Réparation requise.",
      );
    }
    return MANUAL_FICHE_DEFINITION;
  }
  const repository = deps.ficheCollectes;
  const model = await repository?.findById(organizationId, modelId);
  if (
    repository === undefined ||
    model == null ||
    model.id !== modelId ||
    model.organizationId !== organizationId
  ) {
    throw new ConflictError("Modèle de la fiche introuvable. Réparation requise.");
  }
  if (model.version !== 1) {
    throw new ConflictError(
      "Snapshot absent : le modèle a évolué. Une réparation historique est requise.",
    );
  }
  const definition = withSystemTimestampFields(
    await resolveModelDefinition(repository, organizationId, model),
  );
  if (definition.subFiches?.length) {
    throw new ConflictError(
      "Snapshot absent : fiche composée. Une réparation historique est requise.",
    );
  }
  const previous = validateTemplateData(definition, existing.data, {}, true);
  if (!previous.ok || !isDeepStrictEqual(previous.value, existing.data)) {
    throw new ConflictError(
      "Snapshot absent : les données historiques ne correspondent pas exactement au modèle. Réparation requise.",
    );
  }
  patch.recoverDefinition = {
    definition,
    expectedModelId: modelId,
    expectedData: existing.data,
  };
  return definition;
}

/** Met à jour la permission appliquée aux nouvelles fiches du modèle. */
export async function updateFicheDefaultScope(
  deps: ManageFichesDependencies,
  actor: Actor,
  id: string,
  input: unknown,
): Promise<void> {
  assertCan(actor, "fiches_collecte:update");
  if (deps.ficheCollectes === undefined) {
    throw new ValidationError("Bibliothèque de fiches de collecte indisponible");
  }
  const organizationId = organizationOf(actor);
  const current = await deps.ficheCollectes.findById(organizationId, id);
  if (current === null) throw new NotFoundError("Modèle de fiches introuvable");
  const source =
    input !== null && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const scopeMode = parseScopeMode(source.scopeMode);
  if (scopeMode === null || scopeMode === "inherit") {
    throw new ValidationError("Portée par défaut invalide");
  }
  const chatLinkIds = stringIds(source.chatLinkIds);
  if (scopeMode === "restricted" && chatLinkIds.length === 0) {
    throw new ValidationError("Une permission restreinte exige au moins un chatbot");
  }
  await deps.ficheCollectes.setDefaultScope(
    organizationId,
    id,
    scopeMode,
    scopeMode === "restricted" ? chatLinkIds : [],
  );
}

async function resolveFicheDefinition(
  deps: ManageFichesDependencies,
  organizationId: string,
  source: Record<string, unknown>,
): Promise<TemplateDefinition> {
  const ficheCollecteId =
    typeof source.ficheCollecteId === "string" ? source.ficheCollecteId.trim() : "";
  if (ficheCollecteId === "") return MANUAL_FICHE_DEFINITION;
  if (deps.ficheCollectes === undefined) {
    throw new ValidationError("Bibliothèque de fiches de collecte indisponible");
  }
  const fiche = await deps.ficheCollectes.findById(organizationId, ficheCollecteId);
  if (fiche === null) throw new NotFoundError("Fiche de collecte introuvable");
  return resolveModelDefinition(deps.ficheCollectes, organizationId, fiche);
}

/** Snapshot générique, partagé avec les écritures transactionnelles de provisioning. */
export async function resolveModelDefinition(
  repository: Pick<FicheCollecteRepository, "findByKey">,
  organizationId: string,
  model: FicheCollecte,
): Promise<TemplateDefinition> {
  async function toDefinition(
    model: FicheCollecte,
    ancestors: string[],
  ): Promise<TemplateDefinition> {
    if (ancestors.includes(model.key) || ancestors.length > 3)
      throw new ValidationError("Composition de fiches invalide");
    const snapshot = ficheToDefinitionSnapshot(model);
    const keys = [
      ...new Set(
        snapshot.fields.flatMap((field) =>
          (field.type === "fiche" || field.type === "tableau_de_fiches") &&
          field.ficheKey !== undefined
            ? [field.ficheKey]
            : [],
        ),
      ),
    ];
    const subFiches: TemplateDefinition[] = [];
    for (const key of keys) {
      const child = await repository.findByKey(organizationId, key);
      if (child === null) throw new ValidationError(`Sous-fiche introuvable (${key})`);
      subFiches.push(await toDefinition(child, [...ancestors, model.key]));
    }
    return {
      key: snapshot.key,
      sourceFicheId: model.id,
      sourceVersion: model.version,
      label: snapshot.label,
      description: snapshot.description,
      systemPrompt: "",
      fields: snapshot.fields,
      statuses: snapshot.statuses,
      renderTemplate: snapshot.renderTemplate,
      ...(subFiches.length === 0 ? {} : { subFiches }),
    };
  }
  return toDefinition(model, []);
}

/** US-FICHE-001 — liste des fiches (lecture tous rôles). */
export async function listFiches(
  deps: ReadFichesDependencies,
  actor: Actor,
  filter: FicheArchiveFilter = "actives",
  linkLabel: string | string[] | null = null,
  statusKeys: string[] | null = null,
): Promise<Fiche[]> {
  assertCan(actor, "project:read");
  return withFicheAccess(
    { kind: "backoffice", organizationId: organizationOf(actor) },
    async () => {
      return deps.fiches.list(organizationOf(actor), filter, linkLabel, statusKeys);
    },
  );
}

/** US-FICHE-002 — archive / désarchive une fiche (admin/marketeur). */
export async function setFicheArchivee(
  deps: ReadFichesDependencies,
  actor: Actor,
  id: string,
  archivee: boolean,
): Promise<Fiche> {
  assertCan(actor, "project:write");
  return withFicheAccess(
    { kind: "backoffice", organizationId: organizationOf(actor) },
    async () => {
      const updated = await deps.fiches.setArchivee(organizationOf(actor), id, archivee);
      if (updated === null) {
        throw new NotFoundError("Fiche introuvable");
      }
      return updated;
    },
  );
}

/** US-FICHE-001 — lecture d'une fiche (lecture tous rôles). */
export async function getFiche(
  deps: ReadFichesDependencies,
  actor: Actor,
  id: string,
): Promise<Fiche> {
  assertCan(actor, "project:read");
  return withFicheAccess(
    { kind: "backoffice", organizationId: organizationOf(actor) },
    async () => {
      const fiche = await deps.fiches.findById(organizationOf(actor), id);
      if (fiche === null) {
        throw new NotFoundError("Fiche introuvable");
      }
      return fiche;
    },
  );
}

/** Suppression limitée aux fiches créées temporairement par cet acteur. */
export async function deleteTemporaryFiche(
  deps: ReadFichesDependencies,
  actor: Actor,
  id: string,
): Promise<boolean> {
  assertCan(actor, "project:write");
  return withFicheAccess(
    { kind: "backoffice", organizationId: organizationOf(actor) },
    async () => {
      return (
        (await deps.fiches.deleteTemporaryDraft?.(organizationOf(actor), id, actor.id)) === true
      );
    },
  );
}
