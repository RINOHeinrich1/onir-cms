import type { MediaStorage, StoredFile } from "@/application/ports/media-storage";
import {
  FICHE_RESOURCE_MAX_BYTES,
  ficheResourceKeyInfo,
  hasFicheResourceSignature,
} from "@/domain/fiche-resource";

type ResourceRegistryReader = {
  find(organizationId: string, key: string): Promise<{ mime: string; sizeBytes: number } | null>;
};

/** Après autorisation du demandeur : contrôle commun aux routes dashboard et conversation. */
export async function readFicheResource(
  deps: { storage: Pick<MediaStorage, "read">; registry: ResourceRegistryReader },
  organizationId: string,
  key: string,
): Promise<StoredFile | null> {
  const info = ficheResourceKeyInfo(key);
  if (info === null || info.organizationId !== organizationId) return null;
  const registered = info.legacy ? null : await deps.registry.find(organizationId, key);
  if (
    !info.legacy &&
    (registered === null ||
      registered.mime !== info.mime ||
      registered.sizeBytes <= 0 ||
      registered.sizeBytes > FICHE_RESOURCE_MAX_BYTES)
  )
    return null;
  const file = info.legacy
    ? await deps.storage.read(key)
    : await deps.storage.read(key, "fiche-resource");
  if (
    file === null ||
    file.contentType !== info.mime ||
    file.data.byteLength > FICHE_RESOURCE_MAX_BYTES
  )
    return null;
  if (
    registered !== null &&
    (file.data.byteLength !== registered.sizeBytes ||
      (info.customExtension === undefined &&
        !hasFicheResourceSignature(file.data, file.contentType)))
  )
    return null;
  return info.customExtension === undefined
    ? file
    : { ...file, customExtension: info.customExtension };
}
