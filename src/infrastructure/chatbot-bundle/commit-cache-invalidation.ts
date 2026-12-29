import type { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";

export type ImportCommitCache = Pick<RuntimeCache, "prefixFor" | "invalidatePrefix">;

/** Shared post-commit invalidation for V1 and project provisioning. Never runs
 * before a successful COMMIT; invalidation failure is best-effort and never
 * turns a committed creation into a failed one. */
export async function invalidateImportCommitCache(
  organizationId: string,
  linkId: string,
  cache: ImportCommitCache | null = getRuntimeCache(),
): Promise<void> {
  try {
    if (cache === null) return;
    await cache.invalidatePrefix(cache.prefixFor("link-config", organizationId, linkId));
    await cache.invalidatePrefix(cache.prefixFor("model-meta", organizationId));
  } catch {
    // Transactional revisions remain authoritative; TTL is the fallback.
  }
}
