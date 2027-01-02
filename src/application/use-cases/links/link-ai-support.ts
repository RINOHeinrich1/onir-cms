import { ValidationError } from "@/application/errors";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import type { ChatLinkChannels } from "@/domain/entities/chat";
import { resolveTemplateSupportedUsecase } from "@/domain/entities/visual-template";

export function parseAiEnabled(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new ValidationError("Activation IA invalide");
  return value;
}

/** L'IA n'est disponible que si le template la déclare ET expose la capacité messages. */
export function templateSupportsAi(
  manifest:
    | {
        supportedUsecase?: unknown;
        capabilities?: unknown;
      }
    | null
    | undefined,
): boolean {
  if (manifest === null || manifest === undefined) return false;
  const capabilities = Array.isArray(manifest.capabilities) ? manifest.capabilities : [];
  return (
    resolveTemplateSupportedUsecase(manifest as { supportedUsecase?: never }).includes(
      "ai_assistant",
    ) && capabilities.includes("messages")
  );
}

export async function selectedTemplateAiSupport(
  visualTemplates: Pick<VisualTemplateRepository, "findVersion">,
  channels: ChatLinkChannels,
): Promise<{ selected: boolean; supported: boolean }> {
  const channel = channels.page.enabled
    ? channels.page
    : channels.widget.enabled
      ? channels.widget
      : channels.page;
  if (channel.visualTemplateId === null || channel.visualTemplateVersion === null) {
    return { selected: false, supported: false };
  }
  const version = await visualTemplates.findVersion(
    channel.visualTemplateId,
    channel.visualTemplateVersion,
  );
  if (version === null) return { selected: true, supported: false };
  return { selected: true, supported: templateSupportsAi(version.manifest) };
}
