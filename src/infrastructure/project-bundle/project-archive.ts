import { ValidationError } from "@/application/errors";
import { readProjectZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import { packageSha256Hex } from "@/infrastructure/chatbot-bundle/verify-template-package";
import { parseProjectBundle } from "./parse-project-bundle";

function invalid(): never {
  throw new ValidationError("Archive projet invalide");
}

/** All entries must be declared, used, correctly placed and digest-matched.
 * No disk extraction, URL, storage lookup, permission or package trust. */
export function readProjectArchive(archive: Buffer, metadata: Record<string, unknown>) {
  if (Object.keys(metadata).some((k) => k !== "choices" && k !== "basisHash")) invalid();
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
  for (const asset of parsed.bundle.spec.dependencies.assets) {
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
    expected.add(path);
    supplied.set(asset.ref, bytes);
  }
  if (files.size !== expected.size || [...files.keys()].some((p) => !expected.has(p))) invalid();
  return {
    text: JSON.stringify({ ...metadata, bundle: parsed.bundle }),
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
