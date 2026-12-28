import {
  TEMPLATE_PARAM_IMAGE_MAX_BYTES,
  TEMPLATE_PARAM_IMAGE_MIME_TYPES,
} from "@/application/use-cases/template-params/manage-template-param-assets";
import type { PortableAssetDeclaration } from "@/domain/chatbot-bundle/portable-asset";
import { FICHE_RESOURCE_MAX_BYTES } from "@/domain/fiche-resource";
import {
  customFileExtensionAllowed,
  customFileExtensionFromName,
  isFileMime,
  OPAQUE_FILE_MIME,
} from "@/domain/file-formats";
export const PORTABLE_ASSET_LIMITS = {
  presentationBytes: 32 * 1024 * 1024,
  recordBytes: 64 * 1024 * 1024,
  perKind: 100,
} as const;

export function portableAssetSizeValid(asset: PortableAssetDeclaration): boolean {
  const maxBytes =
    asset.kind === "template_param" ? TEMPLATE_PARAM_IMAGE_MAX_BYTES : FICHE_RESOURCE_MAX_BYTES;
  return (
    Number.isSafeInteger(asset.sizeBytes) && asset.sizeBytes > 0 && asset.sizeBytes <= maxBytes
  );
}

export function portableAssetFormatIssue(
  asset: PortableAssetDeclaration,
  customFileExtensions: string,
): string | null {
  const presentation = asset.kind === "template_param";
  if (asset.customExtension !== undefined) {
    if (
      presentation ||
      asset.mime !== OPAQUE_FILE_MIME ||
      customFileExtensionFromName(asset.fileName) !== asset.customExtension ||
      !customFileExtensionAllowed(asset.customExtension, customFileExtensions)
    )
      return "asset_custom_format_forbidden";
  } else if (
    presentation
      ? !TEMPLATE_PARAM_IMAGE_MIME_TYPES.some((mime) => mime === asset.mime)
      : !isFileMime(asset.mime)
  )
    return "asset_mime_invalid";
  return null;
}
