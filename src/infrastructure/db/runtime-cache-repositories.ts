import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import type { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { runtimeCacheConfig } from "@/lib/env";

export function cachedChatbotConfigRepository(
  base: ChatbotConfigRepository,
  cache: RuntimeCache,
): ChatbotConfigRepository {
  const config = runtimeCacheConfig();
  const configKey = (organizationId: string, id: string): string =>
    cache.key("config", organizationId, id);
  const linkPrefix = (organizationId: string, chatLinkId: string): string =>
    cache.prefixFor("link-config", organizationId, chatLinkId);
  const linkKey = (organizationId: string, chatLinkId: string): string =>
    cache.key("link-config", organizationId, chatLinkId);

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
      const cached = await cache.getJson<ChatbotConfig>(linkKey(organizationId, chatLinkId));
      if (cached !== null) return cached;
      const value = await base.currentForLink(organizationId, chatLinkId);
      if (value !== null) {
        await cache.setJson(linkKey(organizationId, chatLinkId), value, config.linkConfigTtlMs);
      }
      return value;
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
>(base: T, cache: RuntimeCache): T {
  const ttl = runtimeCacheConfig().modelTtlMs;
  const listKey = (organizationId: string) => cache.key("model-meta", organizationId, "list");
  const invalidate = (organizationId: string) =>
    cache.invalidatePrefix(cache.prefixFor("model-meta", organizationId));
  const list = async (organizationId: string) => {
    const cached = await cache.getJson<import("@/domain/entities/fiche-collecte").FicheCollecte[]>(
      listKey(organizationId),
    );
    if (cached !== null) return cached;
    const value = await base.list(organizationId);
    await cache.setJson(listKey(organizationId), value, ttl);
    return value;
  };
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
