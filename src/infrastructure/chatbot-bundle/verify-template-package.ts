import { createHash } from "node:crypto";
import { ValidationError } from "@/application/errors";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { validateTemplateSkillsArchive } from "@/application/use-cases/visual-templates/validate-template-skills";
import { type TemplateManifest, validateTemplateManifest } from "@/domain/entities/visual-template";
import { readBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";

export const packageSha256Hex = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const sha256Base64 = (data: Buffer) => createHash("sha256").update(data).digest("base64");
export const packageManifestDigest = (manifest: TemplateManifest) =>
  packageSha256Hex(Buffer.from(canonicalBundleJson(manifest), "utf8"));
function invalid(): never {
  throw new ValidationError("Package du template absent, incohérent ou hors limites");
}
export function packageInventoryDigest(files: ReadonlyMap<string, Buffer>): string {
  const inventory = [...files]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, bytes]) => [path, bytes.length, packageSha256Hex(bytes)]);
  return packageSha256Hex(Buffer.from(canonicalBundleJson(inventory), "utf8"));
}
export function parsePackageSource(files: Map<string, Buffer>): unknown {
  const manifest = files.get("onirtech.template.json");
  if (manifest === undefined || manifest.length > 5 * 1024 * 1024) invalid();
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifest));
  } catch {
    return invalid();
  }
}
export function verifyPackageEntries(files: Map<string, Buffer>, manifest: TemplateManifest): void {
  const entry = files.get(manifest.ui.entry);
  if (entry === undefined || `sha256-${sha256Base64(entry)}` !== manifest.ui.integrity) invalid();
  if (manifest.ui.widget !== undefined) {
    const widget = files.get(manifest.ui.widget.entry);
    if (widget === undefined || `sha256-${sha256Base64(widget)}` !== manifest.ui.widget.integrity)
      invalid();
  }
  validateTemplateSkillsArchive(files, manifest, { sha256Hex: packageSha256Hex, sha256Base64 });
}
export type PortableTemplateIdentity = {
  publisherId: string;
  key: string;
  version: string;
  manifestSha256?: string;
};

/** Read only, with no installation or privileges. A raw official declaration
 * may be accepted for SOURCE integrity, never as proof of platform trust. */
export function verifyIncomingTemplatePackage(bytes: Buffer, identity: PortableTemplateIdentity) {
  const files = readBundleTemplateZip(bytes);
  const raw = parsePackageSource(files);
  const iframe = validateTemplateManifest(raw, { organizationTemplate: true });
  if (!iframe.ok) invalid();
  const platformShape = validateTemplateManifest(raw);
  const candidates = [iframe.value, ...(platformShape.ok ? [platformShape.value] : [])];
  const source = candidates.find(
    (candidate) =>
      candidate.id === identity.key &&
      candidate.version === identity.version &&
      candidate.publisher.id === identity.publisherId &&
      (identity.manifestSha256 === undefined ||
        packageManifestDigest(candidate) === identity.manifestSha256),
  );
  if (source === undefined) invalid();
  verifyPackageEntries(files, source);
  return {
    files,
    raw,
    sourceManifest: source,
    iframeManifest: iframe.value,
    inventoryDigest: packageInventoryDigest(files),
    // The fallback mode is always the native community normalization.
    // Only local authorized exact-version proof can select platform reuse.
  };
}
