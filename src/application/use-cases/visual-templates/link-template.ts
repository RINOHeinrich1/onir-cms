import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  type ChatLink,
  type ChatLinkChannel,
  type ChatLinkSurface,
  type ChatMessage,
  channelsForLink,
  resolveLinkAiEnabled,
} from "@/domain/entities/chat";
import {
  buildTemplateContext,
  type TemplateContextPayload,
  type TemplateFormField,
  type TemplateMessage,
  type TemplateSpec,
} from "@/domain/template-contract";
import { resolveTemplateParams } from "@/domain/template-params";
import { signedAttachmentUrl } from "@/lib/attachment-token";
import { loadTemplateData, type TemplateDataDependencies } from "./load-template-data";

export type LinkTemplateDependencies = {
  visualTemplates: VisualTemplateRepository;
  /** Configuration chatbot (fiches de collecte). */
  configs?: ChatbotConfigRepository;
  /** Fournisseur de données (ADR-0026) — requis seulement pour les contrats `eager`. */
  data?: TemplateDataDependencies;
};

/** Charge le template visuel rattaché au lien (spec), sinon null. */
export async function loadTemplateSpec(
  deps: Pick<LinkTemplateDependencies, "visualTemplates">,
  link: ChatLink,
  surface: ChatLinkSurface = "page",
  channel: ChatLinkChannel = channelsForLink(link)[surface],
): Promise<TemplateSpec | null> {
  if (channel.visualTemplateId === null || channel.visualTemplateVersion === null) return null;
  const template = await deps.visualTemplates.findByIdForOrganization(
    link.organizationId,
    channel.visualTemplateId,
  );
  if (template === null) return null;
  const version = await deps.visualTemplates.findVersion(
    template.id,
    channel.visualTemplateVersion,
  );
  if (version === null) return null;
  const widget = version.manifest.ui.widget;
  if (surface === "widget" && widget === undefined) return null;
  return {
    id: template.id,
    versionId: version.id,
    version: version.version,
    mode: version.mode,
    entryUrl: `/api/template-assets/${template.id}/${version.version}/${
      surface === "widget" && widget !== undefined ? widget.entry : version.entry
    }`,
    frameUrl: `/api/template-frame/${template.id}/${version.version}?surface=${surface}`,
    element:
      surface === "widget" && widget !== undefined ? widget.element : version.manifest.ui.element,
    capabilities: version.manifest.capabilities,
    identificationModes: version.manifest.identificationModes ?? ["contact", "anonymous"],
    // Manifestes legacy (avant ADR-0023) : `params` absent => aucun paramètre.
    params: Array.isArray(version.manifest.params) ? version.manifest.params : [],
    ...(version.manifest.editor === undefined ? {} : { editor: version.manifest.editor }),
    dataContracts: Array.isArray(version.manifest.dataContracts)
      ? version.manifest.dataContracts
      : [],
  };
}

/** Convertit les messages du domaine en messages du contrat. */
export function toContractMessages(
  messages: ChatMessage[],
  organizationId?: string,
): TemplateMessage[] {
  return messages.map((message) => {
    const { blocks, sources, sourceEnrichment } = conversationSourcePayload(
      message.blocks,
      organizationId,
    );
    return {
      id: message.id,
      role: message.role === "user" ? "user" : "assistant",
      content: message.content,
      ...(blocks.length > 0 ? { blocks } : {}),
      ...(sources === undefined ? {} : { sources }),
      ...(sourceEnrichment === undefined ? {} : { sourceEnrichment }),
      ...(message.role === "operator" ? { authorName: "Conseiller" } : {}),
      medias: message.medias.map((media) => ({
        type: media.type,
        libelle: media.libelle,
        url: media.url,
      })),
      ...(message.attachments.length === 0
        ? {}
        : {
            attachments: message.attachments.map((attachment) => ({
              id: attachment.id,
              fieldName: attachment.fieldName,
              fieldLabel: attachment.fieldLabel,
              originalName: attachment.originalName,
              mime: attachment.mime,
              sizeBytes: attachment.sizeBytes,
              createdAt: attachment.createdAt,
              url: organizationId
                ? signedAttachmentUrl(attachment.id, organizationId)
                : `/api/chat/attachments/${attachment.id}/file`,
            })),
          }),
      at: message.createdAt,
    };
  });
}

/**
 * Construit le contexte remis au template (capacités **filtrées**). Les ressources
 * non déclarées ne sont pas fournies (ni média, ni champs du modèle).
 */
export async function buildLinkContext(
  deps: LinkTemplateDependencies,
  link: ChatLink,
  spec: TemplateSpec,
  input: {
    phase: "identity" | "otp" | "auth" | "chat";
    messages: TemplateMessage[];
    consent: { texte: string; lien: string } | null;
    theme?: Record<string, string>;
    /** Aperçu : valeurs non enregistrées qui remplacent celles du lien. */
    paramsOverride?: unknown;
    /** Canal courant (ADR-0041). Défaut : surface legacy du lien. */
    surface?: ChatLinkSurface;
    channel?: ChatLinkChannel;
  },
): Promise<TemplateContextPayload> {
  const caps = spec.capabilities;
  let modelForm: TemplateFormField[] | null = null;
  let collectionForm: TemplateContextPayload["state"]["collectionForm"];
  if (caps.includes("modelForm")) {
    const binding = link.collectionBinding ?? null;
    if (binding !== null && binding.fiches.length > 0) {
      modelForm = binding.fiches[0]?.fields ?? null;
      collectionForm = {
        available: true,
        forms: binding.fiches.map((fiche) => ({
          ficheKey: fiche.ficheKey,
          label: fiche.label,
          fields: fiche.fields,
        })),
      };
    } else {
      // Compatibilité historique : configuration chatbot/fiches IA.
      const config =
        deps.configs !== undefined && typeof link.currentConfigId === "string"
          ? await deps.configs.findById(link.organizationId, link.currentConfigId)
          : null;
      const byKey = new Map<string, NonNullable<typeof config>["fiches"][number]>();
      const addFiches = (fiches: NonNullable<typeof config>["fiches"]): void => {
        for (const fiche of fiches) {
          byKey.set(fiche.key, fiche);
          if (fiche.subFiches !== undefined) addFiches(fiche.subFiches);
        }
      };
      if (config !== null) addFiches(config.fiches);
      const toFormFields = (
        fields: NonNullable<typeof config>["fiches"][number]["fields"],
      ): TemplateFormField[] =>
        fields.map((field) => {
          const child = field.ficheKey === undefined ? undefined : byKey.get(field.ficheKey);
          return {
            name: field.name,
            label: field.label,
            type: field.type,
            required: field.required,
            ...(field.options === undefined ? {} : { options: field.options }),
            ...(field.unit === undefined ? {} : { unit: field.unit }),
            ...(field.file === undefined
              ? {}
              : {
                  accept: field.file.accept,
                  maxFiles: field.file.maxFiles,
                  maxBytes: field.file.maxBytes,
                }),
            ...(field.ficheKey === undefined ? {} : { ficheKey: field.ficheKey }),
            ...(child === undefined ? {} : { fields: toFormFields(child.fields) }),
          };
        });
      const fields = config?.fiches[0]?.fields;
      if (fields !== undefined && fields.length > 0) {
        modelForm = toFormFields(fields);
      }
      if (config?.collectionMode === "semi_heuristic") {
        collectionForm = {
          available: true,
          forms: config.fiches
            .filter((fiche) => fiche.fields.length > 0)
            .map((fiche) => ({
              ficheKey: fiche.key,
              label: fiche.label,
              fields: toFormFields(fiche.fields),
            })),
        };
      }
    }
  }
  const surface = input.surface ?? link.surface;
  const channel = input.channel ?? channelsForLink(link)[surface];
  const context = buildTemplateContext({
    surface,
    aiEnabled: resolveLinkAiEnabled(link),
    link: { type: link.type, label: link.label },
    locale: "fr",
    brand: { name: "ONIRTECH", logoUrl: null },
    theme: input.theme ?? channel.visualTemplateConfig,
    // Résolution unique, tolérante : défauts ⊕ valeurs (invalid -> défaut).
    params: resolveTemplateParams(
      spec.params,
      input.paramsOverride === undefined ? channel.visualTemplateParams : input.paramsOverride,
    ),
    capabilities: caps,
    consent: input.consent,
    phase: input.phase,
    status: "en_cours",
    messages: input.messages,
    typing: false,
    // Compatibilité de forme uniquement : les données hors conversation passent par les contrats.
    media: { photos: [], liens: [] },
    modelForm,
    ...(collectionForm === undefined ? {} : { collectionForm }),
    pendingAttachments: [],
    // Double garde (ADR-0020) : flag lien exposé au contexte + sources.
    userStateEnabled: link.userStateEnabled,
    knowledgeEnabled: link.sources.connaissances,
  });

  if (deps.data !== undefined) {
    const eager = spec.dataContracts.filter((contract) => contract.loading === "eager");
    if (eager.length > 0) {
      const data: Record<string, unknown> = {};
      for (const contract of eager) {
        const result = await loadTemplateData(deps.data, {
          link,
          spec,
          contractKey: contract.key,
          surface,
        });
        if (result.status === "ok") data[contract.key] = result.data;
      }
      if (Object.keys(data).length > 0) context.resources.data = data;
    }
  }
  return context;
}
