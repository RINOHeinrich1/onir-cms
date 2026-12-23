import { expect, it, vi } from "vitest";

it("M05: global cache OFF prevents business-view reads and writes", async () => {
  const previous = process.env.RUNTIME_CACHE_ENABLED;
  try {
    process.env.RUNTIME_CACHE_ENABLED = "false";
    vi.resetModules(); // runtime cache singleton must be constructed with flag OFF
    const cache = await import("@/infrastructure/db/business-views/runtime-cache");
    const shared = await import("@/infrastructure/cache/runtime-cache");
    expect(shared.getRuntimeCache()).toBeNull();
    expect(cache.runtimeCacheEnabled()).toBe(false);
    await cache.runtimeCacheSet("test-m05-disabled", { rows: [[100]] }, 30);
    expect(await cache.runtimeCacheGet("test-m05-disabled")).toBeNull();
    await cache.runtimeCacheClear();
  } finally {
    if (previous === undefined) delete process.env.RUNTIME_CACHE_ENABLED;
    else process.env.RUNTIME_CACHE_ENABLED = previous;
    vi.resetModules();
  }
});
