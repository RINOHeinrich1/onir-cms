import { beforeEach, describe, expect, it } from "vitest";

process.env.RUNTIME_CACHE_ENABLED = "true";

import {
  runtimeCacheClear,
  runtimeCacheGet,
  runtimeCacheKey,
  runtimeCacheSet,
} from "@/infrastructure/db/business-views/runtime-cache";

describe("runtime cache", () => {
  beforeEach(async () => {
    await runtimeCacheClear();
  });
  it("clé stable et isolation organisation", () => {
    const a = runtimeCacheKey({
      organizationId: "org-a",
      attachmentId: "att",
      surface: "page",
      contractHash: "h",
      parameters: { a: 1, b: 2 },
    });
    const b = runtimeCacheKey({
      organizationId: "org-a",
      attachmentId: "att",
      surface: "page",
      contractHash: "h",
      parameters: { b: 2, a: 1 },
    });
    const c = runtimeCacheKey({
      organizationId: "org-b",
      attachmentId: "att",
      surface: "page",
      contractHash: "h",
      parameters: { a: 1, b: 2 },
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
  it("respecte TTL et désactivation ttl=0", async () => {
    await runtimeCacheSet("k", { ok: true }, 60);
    expect(await runtimeCacheGet("k")).toEqual({ ok: true });
    await runtimeCacheSet("k2", { ok: true }, 0);
    expect(await runtimeCacheGet("k2")).toBeNull();
  });
});
