import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError } from "@/application/errors";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { ChatOperatorScopeRepository } from "@/application/ports/chat-operator-scope-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { ProspectRepository } from "@/application/ports/prospect-repository";
import { resolveConversationLinkScope } from "@/application/use-cases/chat-operators/resolve-chat-scope";
import { getFiche } from "@/application/use-cases/fiche/manage-fiches";
import type { FicheAttachment } from "@/domain/entities/attachment";
import type { Fiche } from "@/domain/entities/fiche";
import { ficheResourceKeyInfo } from "@/domain/fiche-resource";
import { renderTemplateMarkdown } from "@/domain/render-template";
import { buildServerVariables } from "@/domain/template-variables";
import { attachmentMarkdownLink } from "@/lib/attachment-links";

export type RenderFicheDependencies = {
  fiches: FicheRepository;
  prospects: ProspectRepository;
  attachments: AttachmentRepository;
};

export type RenderedFiche = {
  fiche: Fiche;
  /** Pièces jointes rattachées à la fiche (ADR-0034). */
  attachments: FicheAttachment[];
  /** Document Markdown du rapport, prêt à afficher ou télécharger. */
  markdown: string;
};

/**
 * US-FICHE-001 — rendu Markdown d'une fiche (document livrable) à partir de son
 * snapshot de modèle et de ses données. Un seul chemin de rendu, partagé par la
 * page de lecture et le téléchargement (PDF/Markdown).
 */
export async function renderFiche(
  deps: RenderFicheDependencies,
  actor: Actor,
  id: string,
): Promise<RenderedFiche> {
  const organizationId = organizationOf(actor);
  const fiche = await getFiche({ fiches: deps.fiches }, actor, id);
  return renderFicheDocument(deps, organizationId, fiche);
}

/** Rendu d'une fiche déjà autorisée (partagé téléchargement admin/opérateur). */
export async function renderFicheDocument(
  deps: RenderFicheDependencies,
  organizationId: string,
  fiche: Fiche,
): Promise<RenderedFiche> {
  const definition = fiche.definition;
  if (definition === null || definition === undefined) {
    throw new NotFoundError("Définition de fiche introuvable");
  }

  const prospect =
    fiche.prospectId === null
      ? null
      : await deps.prospects.findById(organizationId, fiche.prospectId);

  const attachments = await deps.attachments.listByFiche(organizationId, fiche.id);
  const fileValues: Record<string, string[]> = {};
  for (const attachment of attachments) {
    const names = fileValues[attachment.fieldName] ?? [];
    names.push(attachmentMarkdownLink(attachment.originalName, attachment.id));
    fileValues[attachment.fieldName] = names;
  }

  const markdown =
    definition.renderTemplate.trim() === ""
      ? renderFicheFromFields(definition, fiche.data)
      : renderTemplateMarkdown({
          definition,
          data: fiche.data,
          serverVars: buildServerVariables({ mode: "standard", prospect, conversation: null }),
          date: fiche.createdAt.slice(0, 10),
          fileValues,
        });

  return { fiche, attachments, markdown };
}

export type RenderConversationFicheDependencies = RenderFicheDependencies & {
  conversations: ConversationRepository;
  operatorScopes: ChatOperatorScopeRepository;
};

/**
 * Téléchargement d'une fiche depuis une conversation (opérateur, ADR-0043) :
 * la fiche doit appartenir à la conversation, elle-même dans le périmètre.
 */
export async function renderConversationFiche(
  deps: RenderConversationFicheDependencies,
  actor: Actor,
  conversationId: string,
  ficheId: string,
): Promise<RenderedFiche> {
  assertCan(actor, "conversations:generate_fiche");
  const organizationId = organizationOf(actor);
  const allowedLinkIds = await resolveConversationLinkScope(deps.operatorScopes, actor);
  const conversation = await deps.conversations.findById(
    organizationId,
    conversationId,
    allowedLinkIds,
  );
  if (conversation === null) throw new NotFoundError("Conversation introuvable");
  const fiche = await deps.fiches.findById(organizationId, ficheId);
  if (fiche === null || fiche.conversationId !== conversationId) {
    throw new NotFoundError("Fiche introuvable");
  }
  return renderFicheDocument(deps, organizationId, fiche);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(String).filter(Boolean).join(", ");
  return String(value);
}

/** Rendu minimal des modèles par défaut migrés sans renderTemplate. */
function renderFicheFromFields(
  definition: NonNullable<Fiche["definition"]>,
  data: Record<string, unknown>,
): string {
  const lines = [`# ${definition.label}`, ""];
  for (const field of definition.fields) {
    const raw = data[field.name];
    const value = displayValue(raw);
    if (value === "") continue;
    if (field.type === "file" && typeof raw === "string") {
      const resource = ficheResourceKeyInfo(raw);
      const route = resource?.legacy === false ? "resource" : "photo";
      const image = resource === null || resource.mime.startsWith("image/") ? "!" : "";
      lines.push(
        `## ${field.label}`,
        "",
        `${image}[${field.label}](/api/fiches/${route}?key=${encodeURIComponent(raw)})`,
        "",
      );
      continue;
    }
    lines.push(`## ${field.label}`, "", value, "");
  }
  return lines.join("\n").trimEnd();
}
