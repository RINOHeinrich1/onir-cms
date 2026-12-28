import { ValidationError } from "@/application/errors";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import {
  type ActiveLinkIdentificationMode,
  type ChatLinkChannel,
  type ChatLinkChannels,
  type ChatLinkSurface,
  type ChatLinkType,
  parseVisualTemplateConfig,
  parseWidgetConfig,
} from "@/domain/entities/chat";
import {
  mergeTemplateParams,
  type TemplateParamSchema,
  type TemplateParamValues,
} from "@/domain/template-params";
import { parseIdentificationMode, parseSurface } from "./link-fields";
import { prepareLinkParams } from "./link-params";
import { validateWidgetLink } from "./widget-link";

type ChannelSource = Record<string, unknown>;

export type ResolveLinkChannelsInput = {
  type: ChatLinkType;
  /** Corps de création/édition ; `channels` est optionnel (compatibilité). */
  source: Record<string, unknown>;
  /** Canaux existants en édition. */
  existing?: ChatLinkChannels;
  /** Politique par défaut du canal page (création). */
  defaultConfidentialiteId?: string | null;
  visualTemplates: Pick<VisualTemplateRepository, "findVersion" | "findAssignedById">;
  organizationId: string;
};

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function channelSource(
  source: Record<string, unknown>,
  channel: ChatLinkSurface,
): ChannelSource | null {
  const channels = object(source.channels);
  if (channels === null) return null;
  return object(channels[channel]);
}

function has(source: ChannelSource, key: string): boolean {
  return Object.hasOwn(source, key);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function enabledFor(
  channel: ChatLinkSurface,
  raw: ChannelSource | null,
  existing: ChatLinkChannel | undefined,
  legacySurface: ChatLinkSurface,
): boolean {
  if (raw !== null && has(raw, "enabled")) return raw.enabled === true;
  if (existing !== undefined) return existing.enabled;
  return legacySurface === channel;
}

async function templateSchema(
  visualTemplates: ResolveLinkChannelsInput["visualTemplates"],
  id: string | null,
  version: string | null,
): Promise<TemplateParamSchema[]> {
  if (id === null || version === null) return [];
  const found = await visualTemplates.findVersion(id, version);
  return found?.manifest.params ?? [];
}

/** Native channel identity rules, shared with the portable read-only preview.
 * The legacy form may normalize a specific widget; portable callers compare
 * the result to the declared value rather than silently changing the policy. */
export function resolveChannelIdentification(
  type: ChatLinkType,
  channel: ChatLinkSurface,
  value: unknown,
  explicit: boolean,
): ActiveLinkIdentificationMode {
  let identificationMode = parseIdentificationMode(value);
  if (type === "specifique") {
    if (channel === "page" && identificationMode !== "contact") {
      throw new ValidationError(
        "Un lien spécifique utilise l’utilisateur rattaché : le mode anonyme est indisponible",
      );
    }
    identificationMode = "contact";
  }
  if (channel === "widget" && type === "standard") {
    if (explicit && value !== "anonymous") {
      throw new ValidationError("Un widget standard ne peut pas utiliser le formulaire de contact");
    }
    identificationMode = "anonymous";
  }
  return identificationMode;
}

export function assertChannelPrivacy(channel: ChatLinkSurface, id: string | null): void {
  if (channel === "widget" && id !== null) {
    throw new ValidationError("Un widget ne peut pas porter de politique de confidentialité");
  }
}

export function assertChannelCombination(
  type: ChatLinkType,
  pageMode: string,
  widgetEnabled: boolean,
): void {
  if (pageMode === "internal") {
    if (type !== "standard") {
      throw new ValidationError("Un assistant interne doit être un lien standard");
    }
    if (widgetEnabled) {
      throw new ValidationError("Un assistant interne ne peut pas être diffusé en widget");
    }
  }
}

async function resolveChannel(
  input: ResolveLinkChannelsInput,
  channel: ChatLinkSurface,
  raw: ChannelSource | null,
  existing: ChatLinkChannel | undefined,
  legacySurface: ChatLinkSurface,
): Promise<ChatLinkChannel> {
  const enabled = enabledFor(channel, raw, existing, legacySurface);

  const explicitIdentification = raw !== null && has(raw, "identificationMode");
  const identificationMode = resolveChannelIdentification(
    input.type,
    channel,
    explicitIdentification ? raw.identificationMode : existing?.identificationMode,
    explicitIdentification,
  );

  let confidentialiteId: string | null = existing?.confidentialiteId ?? null;
  if (channel === "widget") {
    if (raw !== null && has(raw, "confidentialiteId"))
      assertChannelPrivacy(channel, stringOrNull(raw.confidentialiteId));
    confidentialiteId = null;
  } else if (raw !== null && has(raw, "confidentialiteId")) {
    confidentialiteId = stringOrNull(raw.confidentialiteId);
  } else if (existing === undefined) {
    confidentialiteId = input.defaultConfidentialiteId ?? null;
  }

  const visualTemplateId =
    raw !== null && has(raw, "visualTemplateId")
      ? stringOrNull(raw.visualTemplateId)
      : (existing?.visualTemplateId ?? null);
  const visualTemplateVersion =
    raw !== null && has(raw, "visualTemplateVersion")
      ? stringOrNull(raw.visualTemplateVersion)
      : (existing?.visualTemplateVersion ?? null);

  const visualTemplateConfig =
    raw !== null && has(raw, "visualTemplateConfig")
      ? parseVisualTemplateConfig(raw.visualTemplateConfig)
      : (existing?.visualTemplateConfig ?? {});

  const oldSchema = await templateSchema(
    input.visualTemplates,
    existing?.visualTemplateId ?? null,
    existing?.visualTemplateVersion ?? null,
  );
  const newSchema = await templateSchema(
    input.visualTemplates,
    visualTemplateId,
    visualTemplateVersion,
  );
  let visualTemplateParams: TemplateParamValues = mergeTemplateParams(
    oldSchema,
    newSchema,
    existing?.visualTemplateParams ?? {},
  ).values;
  if (raw !== null && has(raw, "visualTemplateParams")) {
    const prepared = await prepareLinkParams(
      input.visualTemplates,
      visualTemplateId,
      visualTemplateVersion,
      raw.visualTemplateParams,
    );
    visualTemplateParams = { ...visualTemplateParams, ...prepared };
  }

  let widgetConfig = parseWidgetConfig(
    raw !== null && has(raw, "widgetConfig") ? raw.widgetConfig : existing?.widgetConfig,
  );

  if (visualTemplateId !== null && visualTemplateId !== (existing?.visualTemplateId ?? null)) {
    const assigned = await input.visualTemplates.findAssignedById(
      input.organizationId,
      visualTemplateId,
    );
    if (assigned === null) {
      throw new ValidationError("Template visuel introuvable");
    }
  }

  if (channel === "widget" && enabled) {
    const widgetInfo = await validateWidgetLink(input.visualTemplates, input.organizationId, {
      surface: "widget",
      type: input.type,
      identificationMode,
      confidentialiteId,
      visualTemplateId,
      visualTemplateVersion,
      widgetConfig,
    });
    widgetConfig = widgetInfo?.widgetConfig ?? widgetConfig;
  }

  return {
    channel,
    enabled,
    identificationMode,
    confidentialiteId,
    visualTemplateId,
    visualTemplateVersion,
    visualTemplateConfig,
    visualTemplateParams,
    widgetConfig,
  };
}

/**
 * Résout les deux canaux d'un lien.
 * - `source.channels` présent : patch par canal (création ou édition) ;
 * - absent : compatibilité avec `surface` + champs historiques.
 */
export async function resolveLinkChannels(
  input: ResolveLinkChannelsInput,
): Promise<ChatLinkChannels> {
  const legacySurface =
    "surface" in input.source
      ? parseSurface(input.source.surface)
      : input.existing?.page.enabled
        ? "page"
        : input.existing?.widget.enabled
          ? "widget"
          : "page";
  const channels = object(input.source.channels);
  const pageRaw = channelSource(input.source, "page");
  const widgetRaw = channelSource(input.source, "widget");
  const existing = input.existing;
  const useLegacySource = channels === null;

  const page = await resolveChannel(
    input,
    "page",
    pageRaw ?? (useLegacySource && legacySurface === "page" ? input.source : null),
    existing?.page,
    legacySurface,
  );
  const widget = await resolveChannel(
    input,
    "widget",
    widgetRaw ?? (useLegacySource && legacySurface === "widget" ? input.source : null),
    existing?.widget,
    legacySurface,
  );
  assertChannelCombination(input.type, page.identificationMode, widget.enabled);
  return { page, widget };
}
