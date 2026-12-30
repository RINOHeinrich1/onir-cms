import { createHash } from "node:crypto";
import { ValidationError } from "@/application/errors";
import {
  readBundleTemplateZip,
  readProjectZip,
  writeProjectZip,
} from "@/infrastructure/archive/chatbot-bundle-zip";
import { packageSha256Hex } from "@/infrastructure/chatbot-bundle/verify-template-package";
import { parseProjectBundle } from "./parse-project-bundle";

function invalid(): never {
  throw new ValidationError("Archive projet invalide");
}

type ProjectArchiveAsset = {
  ref: string;
  kind: string;
  mime: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  archivePath?: string;
};

function verifiedArchiveFiles(archive: Buffer) {
  const files = readProjectZip(archive);
  const manifest = files.get("project.json");
  if (!manifest) return invalid();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(manifest);
  } catch {
    return invalid();
  }
  const parsed = parseProjectBundle(text);
  if (!parsed.ok) return invalid();
  const used = new Set(parsed.assetUses.map((u) => u.ref));
  const supplied = new Map<string, Buffer>();
  const expected = new Set(["project.json"]);
  for (const asset of parsed.bundle.spec.dependencies.assets as readonly ProjectArchiveAsset[]) {
    // An explicitly reused package may be omitted, but only when no archive
    // path is declared. B3 must independently attest the selected local bytes.
    if (asset.kind === "template_package" && asset.archivePath === undefined) continue;
    const path = asset.archivePath;
    if (
      !used.has(asset.ref) ||
      !path ||
      expected.has(path) ||
      !path.startsWith(asset.kind === "template_package" ? "templates/" : "assets/")
    )
      invalid();
    const bytes = files.get(path);
    if (!bytes || bytes.length !== asset.sizeBytes || packageSha256Hex(bytes) !== asset.sha256)
      return invalid();
    if (asset.kind === "template_package") readBundleTemplateZip(bytes);
    expected.add(path);
    supplied.set(asset.ref, bytes);
  }
  if (files.size !== expected.size || [...files.keys()].some((p) => !expected.has(p))) invalid();
  return { text, supplied, parsed };
}

/** All entries must be declared, used, correctly placed and digest-matched.
 * No disk extraction, URL, storage lookup, permission or package trust. */
export function readProjectArchive(archive: Buffer, metadata: Record<string, unknown>) {
  if (Object.keys(metadata).some((k) => k !== "choices" && k !== "basisHash")) invalid();
  const { text, supplied } = verifiedArchiveFiles(archive);
  return {
    text: JSON.stringify({ ...metadata, bundle: JSON.parse(text) }),
    supplied,
  };
}

/** Final-stage metadata adds only a comparison fingerprint. Native ZIP
 * integrity and strict metadata rules continue to govern earlier stages. */
export function readFinalProjectArchive(archive: Buffer, metadata: Record<string, unknown>) {
  const { confirmPlanHash, ...decision } = metadata;
  if (
    Object.hasOwn(metadata, "confirmPlanHash") &&
    (typeof confirmPlanHash !== "string" || !/^sha256:[a-f0-9]{64}$/.test(confirmPlanHash))
  )
    invalid();
  const result = readProjectArchive(archive, decision);
  return {
    ...result,
    text:
      confirmPlanHash === undefined
        ? result.text
        : JSON.stringify({ ...JSON.parse(result.text), confirmPlanHash }),
  };
}

/** Commit-stage archive envelope: metadata mirrors the JSON commit envelope
 * without `bundle`, which is read from `project.json`. Bytes are returned
 * separately for supplied-asset verification by the native commit. */
export function readProjectCommitArchive(archive: Buffer, metadata: Record<string, unknown>) {
  const allowed = [
    "choices",
    "basisHash",
    "planHash",
    "confirmation",
    "idempotencyKey",
    "secretValues",
  ];
  if (
    Object.keys(metadata).some((k) => !allowed.includes(k)) ||
    !allowed.every((k) => Object.hasOwn(metadata, k))
  )
    invalid();
  const { text, supplied } = verifiedArchiveFiles(archive);
  return { bundleText: text, supplied };
}

/** Ephemeral tenant-bound capture of already authorized reads. A digest is an
 * integrity lookup within this request, never a storage key or proof. */
export function createProjectArchiveCapture() {
  const captured = new Map<string, Buffer>();
  let total = 0;
  return {
    capture(sha256: string, data: Buffer) {
      if (captured.has(sha256)) return;
      total += data.length;
      if (total > 64 * 1024 * 1024 || captured.size >= 100) invalid();
      captured.set(sha256, data);
    },
    assemble(text: string): { text: string; archive: Buffer; archiveDigest: string } {
      const doc = JSON.parse(text) as {
        spec: { dependencies: { assets: ProjectArchiveAsset[] } };
      };
      const files = new Map<string, Buffer>();
      for (const asset of doc.spec.dependencies.assets) {
        const bytes = captured.get(asset.sha256);
        if (
          bytes === undefined ||
          bytes.length !== asset.sizeBytes ||
          packageSha256Hex(bytes) !== asset.sha256
        )
          invalid();
        if (asset.kind === "template_package") {
          if (asset.mime !== "application/zip") invalid();
          readBundleTemplateZip(bytes);
        }
        const path = `${asset.kind === "template_package" ? "templates" : "assets"}/${asset.fileName}`;
        if (files.has(path)) invalid();
        files.set(path, bytes);
        asset.archivePath = path;
      }
      const finalText = JSON.stringify(doc);
      const checked = parseProjectBundle(finalText);
      if (!checked.ok) invalid();
      const archive = writeProjectZip(
        new Map([["project.json", Buffer.from(finalText, "utf8")], ...files]),
      );
      return {
        text: finalText,
        archive,
        archiveDigest: createHash("sha256").update(archive).digest("hex"),
      };
    },
  };
}
