import { ValidationError } from "@/application/errors";
import type { MediaStorage } from "@/application/ports/media-storage";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import type { TemplatePackageReader } from "@/application/use-cases/chatbot-bundle/export-link-dependencies";
import { mimeByExtension, validateTemplateManifest } from "@/domain/entities/visual-template";
import { writeBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";

import {
  packageManifestDigest,
  packageSha256Hex,
  parsePackageSource,
  verifyPackageEntries,
} from "./verify-template-package";

const GLOBAL = /^[0-9a-f-]{36}\.[a-z0-9]+$/;
const MAX = 20 * 1024 * 1024;
function invalid(): never {
  throw new ValidationError("Package du template absent, incohérent ou hors limites");
}
/** Exact version selected by the trusted B02 projection; recheck scope here.
 * No redistribution grant: maintainer explicitly chose native access only.
 * This reader never accepts a client-supplied storage key or package path. */
export function templatePackageReader(
  templates: Pick<
    VisualTemplateRepository,
    "findAssignedById" | "findVersionForOrganization" | "listAssets"
  >,
  storage: Pick<MediaStorage, "read">,
  capture: (sha256: string, bytes: Buffer) => void,
): TemplatePackageReader {
  return {
    async readVerified(org, templateId, versionNumber) {
      const template = await templates.findAssignedById(org, templateId);
      const version = await templates.findVersionForOrganization(org, templateId, versionNumber);
      if (
        template === null ||
        template.id !== templateId ||
        template.disabledAt !== null ||
        (template.ownerOrganizationId !== null && template.ownerOrganizationId !== org) ||
        version === null ||
        version.templateId !== templateId ||
        version.version !== versionNumber ||
        version.disabledAt !== null ||
        version.healthStatus === "error" ||
        version.manifest.id !== template.key ||
        version.manifest.version !== versionNumber ||
        version.manifest.ui.integrity !== version.integrity ||
        version.manifest.ui.entry !== version.entry
      )
        invalid();
      const assets = await templates.listAssets(version.id);
      if (assets.length < 1 || assets.length > 500) invalid();
      const files = new Map<string, Buffer>();
      let total = 0;
      for (const row of [...assets].sort((a, b) =>
        a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
      )) {
        const prefix = `orgs/${org}/`;
        const validKey =
          template.ownerOrganizationId === null
            ? GLOBAL.test(row.storageKey)
            : row.storageKey.startsWith(prefix) && GLOBAL.test(row.storageKey.slice(prefix.length));
        if (
          row.versionId !== version.id ||
          !validKey ||
          files.has(row.path) ||
          !Number.isSafeInteger(row.size) ||
          row.size < 1 ||
          row.size > 10 * 1024 * 1024 ||
          !/^[a-f0-9]{64}$/.test(row.sha256) ||
          row.mime !== mimeByExtension(row.path)
        )
          invalid();
        total += row.size;
        if (total > MAX) invalid();
        const file = await storage.read(row.storageKey);
        if (
          file === null ||
          file.data.length !== row.size ||
          packageSha256Hex(file.data) !== row.sha256
        )
          invalid();
        files.set(row.path, file.data);
      }
      // Keep original manifest bytes: the stored normalized manifest has a
      // different data-contract shape and is not an installable source manifest.
      const raw = parsePackageSource(files);
      const checked = validateTemplateManifest(raw, {
        organizationTemplate: template.ownerOrganizationId !== null,
      });
      const expectedLocal = checked.ok ? { ...checked.value, id: version.manifest.id } : null;
      if (
        !checked.ok ||
        expectedLocal === null ||
        packageManifestDigest(expectedLocal) !== packageManifestDigest(version.manifest)
      )
        invalid();
      verifyPackageEntries(files, checked.value);
      // Export the normalized local identity so an aliased private template can
      // be reimported. The source package was already integrity-checked above.
      const exportedFiles = new Map(files);
      // Preserve the source manifest shape (notably data.contracts) while
      // applying only the deterministic local identity alias.
      const exportedRaw = { ...(raw as Record<string, unknown>), id: version.manifest.id };
      exportedFiles.set("onirtech.template.json", Buffer.from(JSON.stringify(exportedRaw), "utf8"));
      const bytes = writeBundleTemplateZip(exportedFiles);
      const sha256 = packageSha256Hex(bytes);
      capture(sha256, bytes);
      return {
        sizeBytes: bytes.length,
        sha256,
        manifestSha256: packageManifestDigest(version.manifest),
      };
    },
  };
}
