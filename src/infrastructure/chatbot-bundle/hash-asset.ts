import { createHash } from "node:crypto";

/** B03.C2: hash of actual bytes, distinct from canonical JSON manifest hashes. */
export function sha256BundleAsset(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
