export type RuntimeCacheEntry<T> = { value: T; expiresAt: number };
export type RuntimeCacheKeyInput = {
  organizationId: string;
  attachmentId: string;
  surface: string;
  contractHash: string;
  parameters: Record<string, unknown>;
};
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
const entries = new Map<string, RuntimeCacheEntry<unknown>>();
const MAX_ENTRIES = 200;
export function runtimeCacheEnabled(): boolean {
  return process.env.RUNTIME_CACHE_ENABLED !== "false";
}
export function runtimeCacheGet<T>(key: string): T | null {
  const entry = entries.get(key);
  if (entry === undefined) return null;
  if (entry.expiresAt <= Date.now()) {
    entries.delete(key);
    return null;
  }
  return entry.value as T;
}
export function runtimeCacheSet(key: string, value: unknown, ttlSeconds: number): void {
  if (!runtimeCacheEnabled() || ttlSeconds <= 0) return;
  if (entries.size >= MAX_ENTRIES) {
    const first = entries.keys().next().value;
    if (first !== undefined) entries.delete(first);
  }
  entries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}
export function runtimeCacheClear(): void {
  entries.clear();
}
