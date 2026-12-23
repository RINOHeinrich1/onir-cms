import { getRuntimeCache } from "@/infrastructure/cache/runtime-cache";

export type RuntimeCacheEntry<T> = { value: T; expiresAt: number };
export type RuntimeCacheKeyInput = {
  organizationId: string;
  attachmentId: string;
  surface: string;
  contractHash: string;
  parameters: Record<string, unknown>;
};
const NAMESPACE = "business-views";
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
export function runtimeCacheKey(input: RuntimeCacheKeyInput): string {
  return [
    input.organizationId,
    input.attachmentId,
    input.surface,
    input.contractHash,
    stable(input.parameters),
  ].join("|");
}
export function runtimeCacheEnabled(): boolean {
  return getRuntimeCache() !== null;
}
export async function runtimeCacheGet<T>(key: string): Promise<T | null> {
  const cache = getRuntimeCache();
  if (cache === null) return null;
  return cache.getJson<T>(cache.key(NAMESPACE, key));
}
export async function runtimeCacheSet(
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  const cache = getRuntimeCache();
  if (cache === null || ttlSeconds <= 0) return;
  await cache.setJson(cache.key(NAMESPACE, key), value, ttlSeconds * 1000);
}
export async function runtimeCacheClear(): Promise<void> {
  const cache = getRuntimeCache();
  if (cache === null) return;
  await cache.invalidatePrefix(cache.prefixFor(NAMESPACE));
}
