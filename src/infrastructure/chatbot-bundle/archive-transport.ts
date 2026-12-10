import { createHash } from "node:crypto";
import { ValidationError } from "@/application/errors";
import { collectPortableAssetUses } from "@/application/use-cases/chatbot-bundle/validate-bundle";
import { readChatbotZip, writeChatbotZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import { parseBundle } from "./parse-bundle";

type Asset = {
  ref: string;
  kind: "template_package" | "template_param" | "fiche_resource";
  fileName: string;
  sizeBytes: number;
  sha256: string;
  archivePath?: string;
};
type Manifest = {
  dependencies: { assets: Asset[]; recordReferences: unknown[]; secrets: unknown[] };
  exportReport?: {
    complete: boolean;
    warnings: { code: string }[];
    omissions: unknown[];
  };
};
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function invalid(): never {
  throw new ValidationError("Archive ou ressource portable invalide");
}
function manifest(text: string): Manifest {
  const parsed = parseBundle(text);
  if (!parsed.ok) invalid();
  const { issues, uses } = collectPortableAssetUses(parsed.bundle);
  const doc = parsed.bundle as Manifest;
  const used = new Set(uses.map((use) => use.ref));
  if (issues.length > 0 || doc.dependencies.assets.some((asset) => !used.has(asset.ref))) invalid();
  return doc;
}
function verify(asset: Asset, bytes: Buffer | undefined): Buffer {
  if (bytes === undefined || bytes.length !== asset.sizeBytes || hash(bytes) !== asset.sha256)
    invalid();
  return bytes;
}

/** Only an ephemeral, tenant-bound capture of already authorized B02 reads.
 * A digest is an integrity lookup within this request, never a storage key or
 * proof of ownership. No cross-tenant or persistent deduplication. */
export function createArchiveCapture() {
  const captured = new Map<string, Buffer>();
  let total = 0;
  return {
    capture(sha256: string, data: Buffer) {
      if (captured.has(sha256)) return;
      total += data.length;
      if (total > 64 * 1024 * 1024 || captured.size >= 100) invalid();
      captured.set(sha256, data);
    },
    /** B06.A base: physical presentation/record assets only. Template packages
     * must come through an explicit redistribution-authorized native reader.
     * Until that policy is available, reject rather than invent a grant. */
    assemble(text: string): { text: string; archive: Buffer; archiveDigest: string } {
      const doc = manifest(text);
      const files = new Map<string, Buffer>();
      for (const asset of doc.dependencies.assets) {
        if (asset.kind === "template_package") invalid();
        const path = `assets/${asset.fileName}`;
        if (files.has(path)) invalid();
        files.set(path, verify(asset, captured.get(asset.sha256)));
        asset.archivePath = path;
      }
      if (doc.exportReport !== undefined) {
        // Only remove diagnostics that the actual included bytes resolve.
        doc.exportReport.warnings = doc.exportReport.warnings.filter(
          (w) => w.code !== "presentation_assets_required" && w.code !== "record_assets_required",
        );
        doc.exportReport.complete =
          doc.exportReport.warnings.length === 0 &&
          doc.exportReport.omissions.length === 0 &&
          doc.dependencies.recordReferences.length === 0 &&
          doc.dependencies.secrets.length === 0;
      }
      const finalText = JSON.stringify(doc);
      manifest(finalText);
      const archive = writeChatbotZip(
        new Map([["chatbot.json", Buffer.from(finalText, "utf8")], ...files]),
      );
      return { text: finalText, archive, archiveDigest: hash(archive) };
    },
  };
}

/** Transport-only verification for B06.B. No authorization to import, no
 * storage, package installation or MIME attestation. The B03.C2/native
 * validators must still validate MIME, field constraints and package content. */
export function readBundleArchive(archive: Buffer): {
  text: string;
  supplied: ReadonlyMap<string, Buffer>;
} {
  const files = readChatbotZip(archive);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(files.get("chatbot.json")!);
  } catch {
    return invalid();
  }
  const doc = manifest(text);
  const supplied = new Map<string, Buffer>();
  const expected = new Set(["chatbot.json"]);
  for (const asset of doc.dependencies.assets) {
    const path = asset.archivePath;
    if (path === undefined || expected.has(path)) invalid();
    expected.add(path);
    supplied.set(asset.ref, verify(asset, files.get(path)));
  }
  if (files.size !== expected.size || [...files.keys()].some((path) => !expected.has(path)))
    invalid();
  return { text, supplied };
}
