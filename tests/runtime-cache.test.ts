import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type {
  FicheCollecteRepository,
  FicheModelBundleWriter,
} from "@/application/ports/fiche-collecte-repository";
import { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import {
  cachedChatbotConfigRepository,
  cachedFicheCollecteRepository,
} from "@/infrastructure/db/runtime-cache-repositories";
import type { RuntimeCacheConfig } from "@/lib/env";

const CACHE_CONFIG: RuntimeCacheConfig = {
  enabled: true,
  url: undefined,
  centralUrl: undefined,
  prefix: "test:runtime",
  configTtlMs: 60_000,
  linkConfigTtlMs: 30_000,
  modelTtlMs: 300_000,
  modelEnabled: true,
  modelWarmEnabled: false,
  hotLinks: 0,
  warmIntervalMs: 300_000,
};

const CONFIG = {
  id: "cfg-1",
  organizationId: "org-1",
  chatLinkId: "link-1",
  version: 1,
  behaviorMode: "guided",
  systemPrompt: "",
  simple: {},
  fiches: [],
  dataSelection: { mode: "all", connaissanceIds: [], mediaIds: [] },
  fallback: {},
  searchTool: {},
  createdBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
} as never;

afterEach(() => {
  vi.useRealTimers();
});

describe("cache runtime", () => {
  it("sert depuis la mémoire et respecte le TTL", async () => {
    vi.useFakeTimers();
    const cache = new RuntimeCache(CACHE_CONFIG);
    await cache.setJson("k", { value: 1 }, 1_000);
    await expect(cache.getJson("k")).resolves.toEqual({ value: 1 });
    vi.advanceTimersByTime(1_001);
    await expect(cache.getJson("k")).resolves.toBeNull();
  });

  it("ne rappelle pas PostgreSQL pour une config immuable", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let calls = 0;
    const base: ChatbotConfigRepository = {
      currentForLink: async () => null,
      findById: async () => {
        calls += 1;
        return CONFIG;
      },
      listVersions: async () => [],
      createVersion: async () => CONFIG,
    };
    const repo = cachedChatbotConfigRepository(base, cache, async () => "revision-1");
    await repo.findById("org-1", "cfg-1");
    await repo.findById("org-1", "cfg-1");
    expect(calls).toBe(1);
  });

  it("invalide la configuration liée après createVersion", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let currentCalls = 0;
    let revision = "revision-1";
    const current = { ...(CONFIG as object), id: "cfg-current", version: 1 } as never;
    const next = { ...(CONFIG as object), id: "cfg-next", version: 2 } as never;
    const base: ChatbotConfigRepository = {
      currentForLink: async () => {
        currentCalls += 1;
        return currentCalls === 1 ? current : next;
      },
      findById: async () => current,
      listVersions: async () => [],
      createVersion: async () => {
        revision = "revision-2";
        return next;
      },
    };
    const repo = cachedChatbotConfigRepository(base, cache, async () => revision);
    await repo.currentForLink("org-1", "link-1");
    await repo.currentForLink("org-1", "link-1");
    expect(currentCalls).toBe(1);
    await repo.createVersion("org-1", "link-1", {} as never, null);
    await expect(repo.currentForLink("org-1", "link-1")).resolves.toMatchObject({ id: "cfg-next" });
    expect(currentCalls).toBe(2);
  });

  it("met en cache la liste canonique des modèles et l'invalide après écriture", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let listCalls = 0;
    let revision = "revision-1";
    const model = { ...(CONFIG as object), id: "model-1", key: "products" } as never;
    const base = {
      list: async () => {
        listCalls += 1;
        return [model];
      },
      findById: async () => model,
      findByKey: async () => model,
      create: async () => {
        revision = "revision-2";
        return model;
      },
      createBundle: async () => [model],
      updateVersion: async () => model,
      setRetrieval: async () => model,
      setDefaultScope: async () => model,
      delete: async () => true,
      listVersions: async () => [],
      findVersion: async () => null,
    } as unknown as FicheCollecteRepository & FicheModelBundleWriter;
    const repo = cachedFicheCollecteRepository(base, cache, async () => revision);
    await repo.list("org-1");
    await repo.list("org-1");
    expect(listCalls).toBe(1);
    expect(await repo.findById("org-1", "model-1")).toEqual(model);
    expect(await repo.findByKey("org-1", "products")).toEqual(model);
    await repo.create("org-1", {} as never, null);
    await repo.list("org-1");
    expect(listCalls).toBe(2);
  });
});

describe("révisions des caches mutables", () => {
  function deferred() {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  it("un stale fill modèle après le dernier contrôle ne réactive pas l'ancienne clé", async () => {
    const cacheA = new RuntimeCache(CACHE_CONFIG);
    const cacheB = new RuntimeCache(CACHE_CONFIG);
    let revision = "old";
    let label = "ancien";
    const base = {
      list: async () => [{ id: "m", key: "model", label }],
    } as unknown as FicheCollecteRepository & FicheModelBundleWriter;
    const read = async () => revision;
    const repoA = cachedFicheCollecteRepository(base, cacheA, read);
    const repoB = cachedFicheCollecteRepository(base, cacheB, read);
    const entered = deferred();
    const resume = deferred();
    const set = cacheA.setJson.bind(cacheA);
    vi.spyOn(cacheA, "setJson").mockImplementation(async (key, value, ttl) => {
      entered.release();
      await resume.promise;
      await set(key, value, ttl);
    });
    const pending = repoA.list("org-1");
    await entered.promise;
    // COMMIT sur B ; aucune notification Valkey vers A.
    revision = "new";
    label = "nouveau";
    await expect(repoB.list("org-1")).resolves.toMatchObject([{ label: "nouveau" }]);
    resume.release();
    await pending;
    await expect(repoA.findByKey("org-1", "model")).resolves.toMatchObject({ label: "nouveau" });
    await expect(
      cacheA.getJson(cacheA.key("model-meta", "org-1", "list", "rev", "old")),
    ).resolves.toMatchObject([{ label: "ancien" }]);
  });

  it("une lecture de configuration commencée avant le COMMIT ne peuple pas la nouvelle clé", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let revision = "old";
    let value = CONFIG;
    const entered = deferred();
    const resume = deferred();
    let first = true;
    const base: ChatbotConfigRepository = {
      currentForLink: async () => {
        const snapshot = value;
        if (first) {
          first = false;
          entered.release();
          await resume.promise;
        }
        return snapshot;
      },
      findById: async () => value,
      listVersions: async () => [],
      createVersion: async () => value,
    };
    const repo = cachedChatbotConfigRepository(base, cache, async () => revision);
    const pending = repo.currentForLink("org-1", "link-1");
    await entered.promise;
    revision = "new";
    value = { ...(CONFIG as object), id: "cfg-2", version: 2 } as never;
    resume.release();
    await pending;
    await expect(
      cache.getJson(cache.key("link-config", "org-1", "link-1", "rev", "old")),
    ).resolves.toBeNull();
    await expect(repo.currentForLink("org-1", "link-1")).resolves.toMatchObject({ id: "cfg-2" });
  });

  it("une révision indisponible n'autorise ni hit ancien ni remplissage", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let revisionAvailable = true;
    let value = CONFIG;
    const base: ChatbotConfigRepository = {
      currentForLink: async () => value,
      findById: async () => value,
      listVersions: async () => [],
      createVersion: async () => value,
    };
    const repo = cachedChatbotConfigRepository(base, cache, async () => {
      if (!revisionAvailable) throw new Error("revision unavailable");
      return "old";
    });
    await repo.currentForLink("org-1", "link-1");
    revisionAvailable = false;
    value = { ...(CONFIG as object), id: "cfg-2" } as never;
    const write = vi.spyOn(cache, "setJson");
    await expect(repo.currentForLink("org-1", "link-1")).resolves.toMatchObject({ id: "cfg-2" });
    expect(write).not.toHaveBeenCalled();
  });
});
