import {
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
} from "@/application/errors";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import { defaultStatusKeyFor } from "@/application/use-cases/fiche/manage-fiche-status";
import type { FicheEventRecorderDependencies } from "@/application/use-cases/webhooks/record-fiche-events";
import type { ChatLink } from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { validateTemplateData } from "@/domain/validate-template-data";

export type SubmitLinkFicheDependencies = {
  links: ChatLinkRepository;
  fiches: FicheRepository;
  ficheCollectes: FicheCollecteRepository;
  attachments?: AttachmentRepository;
  ficheEvents?: FicheEventRecorderDependencies;
};

export type SubmitLinkFicheInput = {
  link: ChatLink;
  ficheKey?: string;
  values: Record<string, unknown>;
  attachments?: Array<{ attachmentId: string; fieldName?: string }>;
  appUserId?: string | null;
};

export type SubmitLinkFicheResult = {
  ok: true;
  ficheId: string;
  ficheKey: string;
  status: string;
};

const MAX_VALUE = 20000;

function normalizeValues(input: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (key.trim() === "") continue;
    if (typeof raw === "string") {
      const value = raw.trim();
      if (value === "") continue;
      if (value.length > 4000) throw new ValidationError(`Valeur trop longue pour ${key}`);
      values[key] = value;
      continue;
    }
    if (typeof raw === "number" || typeof raw === "boolean" || raw === null) {
      values[key] = raw;
      continue;
    }
    if (typeof raw === "object") {
      const serialized = JSON.stringify(raw);
      if (serialized.length > MAX_VALUE) {
        throw new ValidationError(`Valeur trop longue pour ${key}`);
      }
      values[key] = raw;
    }
  }
  return values;
}

function definitionFromModel(model: {
  key: string;
  label: string;
  description: string;
  fields: TemplateDefinition["fields"];
  statuses?: TemplateDefinition["statuses"];
  renderTemplate: string;
}): TemplateDefinition {
  return {
    key: model.key,
    label: model.label,
    description: model.description,
    systemPrompt: "",
    fields: model.fields,
    ...(model.statuses === undefined ? {} : { statuses: model.statuses }),
    renderTemplate: model.renderTemplate,
  };
}

/**
 * Collecte directe d'une fiche depuis un formulaire de template (ADR-0212).
 * Aucune conversation, aucun appel IA ; même pipeline de validation et de
 * stockage que la collecte IA.
 */
export async function submitLinkFiche(
  deps: SubmitLinkFicheDependencies,
  input: SubmitLinkFicheInput,
): Promise<SubmitLinkFicheResult> {
  const { link } = input;
  if (!link.actif) throw new NotFoundError("Lien invalide ou révoqué");
  if (link.expiresAt !== null && new Date(link.expiresAt).getTime() <= Date.now()) {
    throw new UnprocessableError("Lien expiré");
  }
  const binding = link.collectionBinding ?? null;
  if (binding === null || binding.fiches.length === 0) {
    throw new UnprocessableError("Aucune collecte de fiches configurée pour ce projet");
  }
  const target =
    input.ficheKey === undefined
      ? binding.fiches.length === 1
        ? binding.fiches[0]
        : null
      : binding.fiches.find((entry) => entry.ficheKey === input.ficheKey);
  if (target === undefined || target === null) {
    throw new UnprocessableError("Fiche de collecte introuvable");
  }
  const model = await deps.ficheCollectes.findById(link.organizationId, target.modelId);
  if (model === null) throw new NotFoundError("Modèle de fiches introuvable");
  if (model.key !== target.ficheKey) {
    throw new UnprocessableError("Modèle de fiches incohérent avec la liaison");
  }
  const ownership = model.ownershipPolicy ?? "shared";
  if (ownership !== binding.ownership) {
    throw new ValidationError("Politique de propriété incohérente avec le modèle de fiches");
  }
  const appUserId = input.appUserId ?? null;
  if (ownership === "owner" && appUserId === null) {
    throw new ForbiddenError("Cette collecte nécessite un utilisateur inscrit");
  }
  const allowed = new Set(target.fields.map((field) => field.name));
  const provided = normalizeValues(input.values);
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(provided)) {
    if (allowed.has(key)) values[key] = value;
  }
  if (Object.keys(values).length === 0) {
    throw new ValidationError("Aucun champ valide à enregistrer");
  }
  const definition = definitionFromModel(model);
  const requestedAttachments = input.attachments ?? [];
  let storedAttachments: Awaited<
    ReturnType<NonNullable<AttachmentRepository["listForLinkAndIds"]>>
  > = [];
  const attachmentCounts: Record<string, number> = {};
  if (requestedAttachments.length > 0) {
    if (deps.attachments?.listForLinkAndIds === undefined) {
      throw new UnprocessableError("Pièces jointes indisponibles pour cette collecte");
    }
    const ids = [...new Set(requestedAttachments.map((entry) => entry.attachmentId))];
    storedAttachments = await deps.attachments.listForLinkAndIds(link.organizationId, link.id, ids);
    if (storedAttachments.length !== ids.length) {
      throw new ValidationError("Pièce jointe introuvable");
    }
    for (const requested of requestedAttachments) {
      const attachment = storedAttachments.find((entry) => entry.id === requested.attachmentId);
      if (attachment === undefined) throw new ValidationError("Pièce jointe introuvable");
      if (requested.fieldName !== undefined && requested.fieldName !== attachment.fieldName) {
        throw new ValidationError("Champ de pièce jointe incohérent");
      }
      const field = target.fields.find(
        (entry) => entry.name === attachment.fieldName && entry.type === "file",
      );
      if (field === undefined) throw new ValidationError("Champ de pièce jointe non autorisé");
      attachmentCounts[attachment.fieldName] = (attachmentCounts[attachment.fieldName] ?? 0) + 1;
    }
  }
  const validated = validateTemplateData(definition, values, attachmentCounts, true);
  if (!validated.ok) throw new UnprocessableError(validated.errors.join(" ; "));

  let reserved = true;
  if (deps.links.reserveFiches !== undefined) {
    reserved = await deps.links.reserveFiches(link.organizationId, link.id, 1);
  } else if (deps.links.reserveFiche !== undefined) {
    reserved = await deps.links.reserveFiche(link.organizationId, link.id);
  }
  if (!reserved) {
    throw new UnprocessableError(
      "Ce projet a atteint sa limite de fiches. Contactez l'équipe pour l'augmenter.",
    );
  }
  try {
    const fiche = await deps.fiches.create(link.organizationId, {
      conversationId: null,
      appUserId: ownership === "owner" ? appUserId : null,
      createdBy: appUserId,
      definition,
      chatLinkIds: [link.id],
      data: validated.value,
      ficheCollecteId: model.id,
      ficheKey: model.key,
      qualificationStatusKey: target.status ?? defaultStatusKeyFor(definition),
    });
    if (storedAttachments.length > 0) {
      await deps.attachments?.attachToFiche(link.organizationId, fiche.id, storedAttachments);
    }
    if (deps.ficheEvents !== undefined) {
      const hasTriggers = await deps.ficheEvents.endpoints.hasAutomaticTriggers(
        link.organizationId,
        link.id,
        model.key,
      );
      if (hasTriggers) {
        await deps.ficheEvents.events.create({
          organizationId: link.organizationId,
          eventType: "fiche.validated",
          source: "fiche",
          chatLinkId: link.id,
          configId: null,
          ficheKey: model.key,
          conversationId: null,
          ficheInstanceId: null,
          ficheId: fiche.id,
          fieldKey: null,
          payload: {
            ficheKey: model.key,
            ficheLabel: definition.label,
            definition,
            data: fiche.data,
            missingFields: [],
            attachmentCounts,
            status: "complete",
            conversationId: "",
            appUserId: ownership === "owner" ? appUserId : null,
            chatLinkId: link.id,
            configId: null,
            occurredAt: new Date().toISOString(),
          },
        });
      }
    }
    return {
      ok: true,
      ficheId: fiche.id,
      ficheKey: model.key,
      status: fiche.qualificationStatusKey ?? "complete",
    };
  } catch (error) {
    if (deps.links.releaseFiches !== undefined) {
      await deps.links.releaseFiches(link.organizationId, link.id, 1).catch(() => undefined);
    } else {
      await deps.links.releaseFiche?.(link.organizationId, link.id).catch(() => undefined);
    }
    throw error;
  }
}
