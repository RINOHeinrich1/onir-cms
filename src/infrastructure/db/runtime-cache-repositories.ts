import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import type { RuntimeCacheRevisionReader } from "@/infrastructure/db/runtime-cache-revisions";
import { runtimeCacheConfig } from "@/lib/env";

/**
 * La révision lue avant le chargement identifie la seule clé utilisable.
 * Même si une mutation survient entre le second contrôle et setJson(),
 * le remplissage tardif reste sous l'ancienne clé, jamais sous la nouvelle.
 * Une révision indisponible impose un accès direct (pas de clé de secours).
 */
async function readVersioned<T>(
  cache: RuntimeCache,
  revision: () => Promise<string | null>,
  keyForRevision: (value: string) => string,
  load: () => Promise<T>,
  ttlMs: number,
): Promise<T> {
  const readRevision = async (): Promise<string | null> => {
    try {
      return await revision();
    } catch {
      return null;
    }
  };
  const before = await readRevision();
  if (before === null) return load();
  const key = keyForRevision(before);
  const cached = await cache.getJson<T>(key);
  if (cached !== null) return cached;
  const value = await load();
  if (value !== null && (await readRevision()) === before) {
    await cache.setJson(key, value, ttlMs);
  }
  return value;
}

export function cachedChatbotConfigRepository(
  base: ChatbotConfigRepository,
  cache: RuntimeCache,
  readRevision: RuntimeCacheRevisionReader,
): ChatbotConfigRepository {
  const config = runtimeCacheConfig();
  const configKey = (organizationId: string, id: string): string =>
    cache.key("config", organizationId, id);
  const linkPrefix = (organizationId: string, chatLinkId: string): string =>
    cache.prefixFor("link-config", organizationId, chatLinkId);

  return {
    ...base,
    async findById(organizationId, id): Promise<ChatbotConfig | null> {
      const cached = await cache.getJson<ChatbotConfig>(configKey(organizationId, id));
      if (cached !== null) return cached;
      const value = await base.findById(organizationId, id);
      if (value !== null) {
        await cache.setJson(configKey(organizationId, id), value, config.configTtlMs);
      }
      return value;
    },
    async currentForLink(organizationId, chatLinkId): Promise<ChatbotConfig | null> {
      return readVersioned(
        cache,
        () => readRevision(organizationId, chatLinkId),
        (revision) => cache.key("link-config", organizationId, chatLinkId, "rev", revision),
        () => base.currentForLink(organizationId, chatLinkId),
        config.linkConfigTtlMs,
      );
    },
    async createVersion(organizationId, chatLinkId, input, createdBy) {
      const value = await base.createVersion(organizationId, chatLinkId, input, createdBy);
      await cache.invalidatePrefix(linkPrefix(organizationId, chatLinkId));
      return value;
    },
  };
}

export function cachedFicheCollecteRepository<
  T extends import("@/application/ports/fiche-collecte-repository").FicheCollecteRepository &
    import("@/application/ports/fiche-collecte-repository").FicheModelBundleWriter,
>(base: T, cache: RuntimeCache, readRevision: RuntimeCacheRevisionReader): T {
  const ttl = runtimeCacheConfig().modelTtlMs;
  const invalidate = (organizationId: string) =>
    cache.invalidatePrefix(cache.prefixFor("model-meta", organizationId));
  const list = (organizationId: string) =>
    readVersioned(
      cache,
      () => readRevision(organizationId, organizationId),
      (revision) => cache.key("model-meta", organizationId, "list", "rev", revision),
      () => base.list(organizationId),
      ttl,
    );
  return {
    ...base,
    list,
    async findById(organizationId, id) {
      return (await list(organizationId)).find((model) => model.id === id) ?? null;
    },
    async findByKey(organizationId, key) {
      return (await list(organizationId)).find((model) => model.key === key) ?? null;
    },
    async create(organizationId, input, createdBy) {
      const value = await base.create(organizationId, input, createdBy);
      await invalidate(organizationId);
      return value;
    },
    async createBundle(organizationId, entries, createdBy) {
      const value = await base.createBundle(organizationId, entries, createdBy);
      await invalidate(organizationId);
      return value;
    },
    async updateVersion(organizationId, id, input, createdBy) {
      const value = await base.updateVersion(organizationId, id, input, createdBy);
      await invalidate(organizationId);
      return value;
    },
    async setRetrieval(organizationId, id, retrieval) {
      const value = await base.setRetrieval(organizationId, id, retrieval);
      await invalidate(organizationId);
      return value;
    },
    async setDefaultScope(organizationId, id, scopeMode, chatLinkIds) {
      const value = await base.setDefaultScope(organizationId, id, scopeMode, chatLinkIds);
      await invalidate(organizationId);
      return value;
    },
    async delete(organizationId, id) {
      const value = await base.delete(organizationId, id);
      await invalidate(organizationId);
      return value;
    },
  } as T;
}
