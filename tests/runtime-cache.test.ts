import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type {
  FicheCollecteRepository,
  FicheModelBundleWriter,
} from "@/application/ports/fiche-collecte-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import {
  cachedChatbotConfigRepository,
  cachedConnaissanceRepository,
  cachedFicheCollecteRepository,
  cachedMediaRepository,
} from "@/infrastructure/db/runtime-cache-repositories";
import type { RuntimeCacheConfig } from "@/lib/env";

const CACHE_CONFIG: RuntimeCacheConfig = {
  enabled: true,
  url: undefined,
  centralUrl: undefined,
  prefix: "test:runtime",
  configTtlMs: 60_000,
  linkConfigTtlMs: 30_000,
  knowledgeTtlMs: 30_000,
  mediaTtlMs: 30_000,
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
    const repo = cachedChatbotConfigRepository(base, cache);
    await repo.findById("org-1", "cfg-1");
    await repo.findById("org-1", "cfg-1");
    expect(calls).toBe(1);
  });

  it("invalide la configuration liée après createVersion", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let currentCalls = 0;
    const current = { ...(CONFIG as object), id: "cfg-current", version: 1 } as never;
    const next = { ...(CONFIG as object), id: "cfg-next", version: 2 } as never;
    const base: ChatbotConfigRepository = {
      currentForLink: async () => {
        currentCalls += 1;
        return currentCalls === 1 ? current : next;
      },
      findById: async () => current,
      listVersions: async () => [],
      createVersion: async () => next,
    };
    const repo = cachedChatbotConfigRepository(base, cache);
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
    const model = { ...(CONFIG as object), id: "model-1", key: "products" } as never;
    const base = {
      list: async () => {
        listCalls += 1;
        return [model];
      },
      findById: async () => model,
      findByKey: async () => model,
      create: async () => model,
      createBundle: async () => [model],
      updateVersion: async () => model,
      setRetrieval: async () => model,
      setDefaultScope: async () => model,
      delete: async () => true,
      listVersions: async () => [],
      findVersion: async () => null,
    } as unknown as FicheCollecteRepository & FicheModelBundleWriter;
    const repo = cachedFicheCollecteRepository(base, cache);
    await repo.list("org-1");
    await repo.list("org-1");
    expect(listCalls).toBe(1);
    expect(await repo.findById("org-1", "model-1")).toEqual(model);
    expect(await repo.findByKey("org-1", "products")).toEqual(model);
    await repo.create("org-1", {} as never, null);
    await repo.list("org-1");
    expect(listCalls).toBe(2);
  });

  it("range la clé média avec le lien avant le type pour la purge locale", async () => {
    const keys: string[] = [];
    const cache = {
      key: (...parts: string[]) => parts.join(":"),
      prefixFor: (...parts: string[]) => parts.join(":"),
      getJson: async () => null,
      setJson: async (key: string) => {
        keys.push(key);
      },
    } as unknown as RuntimeCache;
    const base = {
      listActivesByTypeForChatLink: async () => [],
    } as unknown as MediaRepository;
    const repo = cachedMediaRepository(base, cache);
    await repo.listActivesByTypeForChatLink?.("org-1", "photo", "link-1");
    expect(keys).toEqual(["media:org-1:link-1:photo:all"]);
  });

  it("invalide la liste de connaissances après une écriture", async () => {
    const cache = new RuntimeCache(CACHE_CONFIG);
    let calls = 0;
    const item = {
      id: "k1",
      organizationId: "org-1",
      titre: "Titre",
      contenu: "Contenu",
      chatLinkIds: [],
      actif: true,
      createdBy: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const items = [item];
    const base: ConnaissanceRepository = {
      findById: async () => null,
      findByTitre: async () => null,
      list: async () => items,
      listActivesForChatLink: async () => {
        calls += 1;
        return items;
      },
      create: async () => item,
      update: async () => item,
      delete: async () => true,
      deleteMany: async () => 1,
    };
    const repo = cachedConnaissanceRepository(base, cache);
    await repo.listActivesForChatLink?.("org-1", "link-1");
    await repo.listActivesForChatLink?.("org-1", "link-1");
    expect(calls).toBe(1);
    await repo.update("org-1", "k1", { titre: "Modifié" });
    await repo.listActivesForChatLink?.("org-1", "link-1");
    expect(calls).toBe(2);
  });
});
