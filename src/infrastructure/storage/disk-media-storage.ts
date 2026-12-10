import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { StorageUnavailableError } from "@/application/errors";
import type { StoredFile } from "@/application/ports/media-storage";
import type { PreparedMediaStorage } from "@/application/ports/prepared-media-storage";
import {
  FICHE_RESOURCE_MAX_BYTES,
  ficheResourceExtension,
  ficheResourceKeyInfo,
  isNewFicheResourceKey,
} from "@/domain/fiche-resource";
import {
  assertPreparedBytes,
  assertPreparedObject,
  prepareMediaObject,
} from "./prepared-media-object";

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

/**
 * Clés valides uniquement — anti-traversée de répertoire :
 * - legacy : `UUID.ext` (fichiers existants, ADR-0025 §10) ;
 * - nouveau : `orgs/<orgId>/UUID.ext`.
 */
const LEGACY_KEY_PATTERN = /^[0-9a-f-]{36}\.[a-z0-9]+$/;
const ORG_KEY_PATTERN = /^orgs\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/;

/** Adapter disque du port `MediaStorage` : fichiers hors base et hors `public/`. */
export function diskMediaStorage(baseDir: string): PreparedMediaStorage {
  const resolve = (key: string, namespace?: "fiche-resource"): string | null => {
    if (
      namespace === "fiche-resource"
        ? isNewFicheResourceKey(key)
        : LEGACY_KEY_PATTERN.test(key) || ORG_KEY_PATTERN.test(key)
    ) {
      return path.join(baseDir, key);
    }
    return null;
  };

  return {
    prepare: prepareMediaObject,
    async putPrepared(object, data) {
      assertPreparedBytes(object, data);
      const target = resolve(object.key, object.namespace);
      if (target === null) throw new Error("Clé préparée invalide");
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, data, { flag: "wx" });
      } catch (error) {
        throw new StorageUnavailableError(undefined, error);
      }
    },
    async existsPrepared(object) {
      assertPreparedObject(object);
      const target = resolve(object.key, object.namespace);
      if (target === null) throw new Error("Clé préparée invalide");
      try {
        await stat(target);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw new StorageUnavailableError(undefined, error);
      }
    },
    async save({ data, contentType, organizationId, namespace, customExtension }): Promise<string> {
      const extension =
        namespace === "fiche-resource"
          ? ficheResourceExtension(contentType, customExtension)
          : (EXTENSION_BY_MIME[contentType] ?? "bin");
      if (
        extension === undefined ||
        (customExtension !== undefined && namespace !== "fiche-resource") ||
        (namespace === "fiche-resource" && organizationId === undefined)
      )
        throw new Error("Ressource de fiche invalide");
      const uuid = randomUUID();
      if (organizationId === undefined) {
        // Assets du catalogue plateforme (templates visuels) : format global.
        await mkdir(baseDir, { recursive: true });
        const key = `${uuid}.${extension}`;
        try {
          await writeFile(path.join(baseDir, key), data);
        } catch (error) {
          throw new StorageUnavailableError(undefined, error);
        }
        return key;
      }
      if (!/^[0-9a-f-]{36}$/.test(organizationId)) {
        throw new Error("Identifiant d'organisation invalide pour le stockage");
      }
      const directory = path.join(
        baseDir,
        "orgs",
        organizationId,
        ...(namespace === "fiche-resource" ? ["fiche-resources"] : []),
      );
      await mkdir(directory, { recursive: true });
      const key = `orgs/${organizationId}/${namespace === "fiche-resource" ? "fiche-resources/" : ""}${uuid}.${extension}`;
      try {
        await writeFile(path.join(baseDir, key), data);
      } catch (error) {
        throw new StorageUnavailableError(undefined, error);
      }
      return key;
    },

    async read(key, namespace): Promise<StoredFile | null> {
      const target = resolve(key, namespace);
      if (target === null) return null;
      try {
        if (namespace === "fiche-resource" && (await stat(target)).size > FICHE_RESOURCE_MAX_BYTES)
          return null;
        const data = await readFile(target);
        if (namespace === "fiche-resource" && data.byteLength > FICHE_RESOURCE_MAX_BYTES)
          return null;
        return {
          data,
          contentType:
            ficheResourceKeyInfo(key)?.mime ??
            MIME_BY_EXTENSION[path.extname(key)] ??
            "application/octet-stream",
        };
      } catch {
        return null;
      }
    },

    async remove(key, namespace): Promise<void> {
      const target = resolve(key, namespace);
      if (target === null) return;
      await rm(target, { force: true });
    },
  };
}
