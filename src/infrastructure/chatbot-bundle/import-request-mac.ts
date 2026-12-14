import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { CommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";

type Scope = { organizationId: string; actorId: string };

/** Exact retry of the bounded parsed request. The bundle string is preserved
 * byte-for-byte; options are canonicalized, slots sorted. Receipt is excluded
 * so a committed result can be recovered after its expiry. Never log inputs. */
export function importRequestMac(
  secret: string,
  scope: Scope,
  input: CommitImportInput,
  archiveDigest?: string,
): string {
  if (!secret) throw new Error("Import MAC key unavailable");
  if (archiveDigest !== undefined && !/^[a-f0-9]{64}$/.test(archiveDigest))
    throw new Error("Invalid archive digest");
  const slots = [...input.secretValues].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHmac("sha256", secret)
    .update(
      canonicalBundleJson([
        archiveDigest === undefined
          ? "onir.bundle.import.request.v1"
          : "onir.bundle.archive.request.v1",
        scope.organizationId,
        scope.actorId,
        input.idempotencyKey,
        input.planHash,
        ...(archiveDigest === undefined ? [] : [archiveDigest]),
        input.preview,
        slots,
      ]),
    )
    .digest("hex");
}

export function sameImportRequestMac(a: string, b: string): boolean {
  return (
    /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  );
}
