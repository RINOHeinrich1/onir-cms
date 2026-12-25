import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { parseExpiresAt } from "@/application/use-cases/links/link-fields";
import { updateChatLink } from "@/application/use-cases/links/manage-chat-links";
import type { ChatLink } from "@/domain/entities/chat";
import { sealAiKey } from "@/lib/ai-crypto";
import { memoryAiModelRepository } from "./helpers/ai-model-memory";
import { memoryAiProviderRepository } from "./helpers/ai-provider-memory";

beforeEach(() => {
  vi.stubEnv("AI_PROVIDER_KEY", "a".repeat(64));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const ACTOR = {
  id: "admin-1",
  role: "admin",
  organizationId: "org-1",
  isSuperAdmin: false,
} as const;

const visualTemplates: VisualTemplateRepository = {
  list: async () => [],
  listForOrganization: async () => [],
  findAssignedById: async () => null,
  listAvailableForOrganization: async () => [],
  listOwnedByOrganization: async () => [],
  findByIdForOrganization: async () => null,
  findPlatformByKey: async () => null,
  findByKeyForOrganization: async () => null,
  findInstallation: async () => null,
  countOwnedByOrganization: async () => 0,
  countLinkUsages: async () => 0,
  listAllPlatformIds: async () => [],
  assignAllToOrganization: async () => undefined,
  assignToAllOrganizations: async () => undefined,
  install: async (organizationId, templateId) => ({
    organizationId,
    templateId,
    installedBy: null,
    installedAt: new Date(0).toISOString(),
    source: "organization_admin" as const,
  }),
  uninstall: async () => false,
  findById: async () => null,
  findByKey: async () => null,
  listVersions: async () => [],
  findVersion: async () => null,
  findVersionForOrganization: async () => null,
  findAsset: async () => null,
  listAssets: async () => [],
  createTemplate: async () => {
    throw new Error("non utilisé");
  },
  createVersion: async () => {
    throw new Error("non utilisé");
  },
  addAsset: async () => {
    throw new Error("non utilisé");
  },
  setDisabled: async () => null,
  getVersionUsage: async () => ({ links: 0, bindings: 0, assets: 0 }),
  setVersionDisabled: async () => null,
  deleteVersion: async () => ({ deleted: false, assetKeys: [] }),
  deleteTemplate: async () => false,
};

function linkRow(expiresAt: string | null): ChatLink {
  return {
    id: "link-1",
    organizationId: "org-1",
    label: "",
    type: "standard",
    surface: "page",
    identificationMode: "contact",
    appUserId: null,
    createdBy: "admin-1",
    actif: true,
    expiresAt,
    sources: { connaissances: true, phototheque: true, lien: true },
    confidentialiteId: null,
    userStateEnabled: false,
    visualTemplateId: null,
    visualTemplateVersion: null,
    visualTemplateConfig: {},
    visualTemplateParams: {},
    widgetConfig: {},
    aiProviderId: null,
    aiModel: null,
    visitCount: 0,
    lastVisitAt: null,
    createdAt: new Date(0).toISOString(),
  };
}

describe("parseExpiresAt", () => {
  it("vide ou absent => sans expiration", () => {
    expect(parseExpiresAt("")).toBeNull();
    expect(parseExpiresAt(undefined)).toBeNull();
    expect(parseExpiresAt(null)).toBeNull();
  });

  it("date seule => fin du jour choisi (minuit UTC du lendemain)", () => {
    expect(parseExpiresAt("2030-05-10")).toBe("2030-05-11T00:00:00.000Z");
  });

  it("refuse le passé", () => {
    expect(() => parseExpiresAt("2020-01-01")).toThrow(/futur/);
  });

  it("refuse l'invalide", () => {
    expect(() => parseExpiresAt("pas-une-date")).toThrow(/invalide/);
  });
});

describe("updateChatLink", () => {
  function repo(current: ChatLink | null) {
    return {
      findById: async () => current,
      findByTokenHash: async () => null,
      list: async () => [],
      create: async () => linkRow(null),
      recordVisit: async () => undefined,
      getTokenEnc: async () => null,
      setLinkToken: async () => null,
      updateDetails: vi.fn(
        async (
          _organizationId: string,
          _id: string,
          patch: Parameters<ChatLinkRepository["updateDetails"]>[2],
        ) => (current === null ? null : { ...current, ...patch }),
      ),
      delete: async () => false,
    } satisfies ChatLinkRepository;
  }

  it("met à jour le libellé et l'expiration (fin de jour inclusive)", async () => {
    const links = repo(linkRow(null));
    const updated = await updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
      label: "  Salon IT  ",
      expiresAt: "2030-06-01",
    });
    expect(updated.label).toBe("Salon IT");
    expect(updated.expiresAt).toBe("2030-06-02T00:00:00.000Z");
  });

  it("retire l'expiration quand la date est vide et conserve le libellé", async () => {
    const links = repo({ ...linkRow("2030-06-02T00:00:00.000Z"), label: "Ancien" });
    const updated = await updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
      expiresAt: "",
    });
    expect(updated.expiresAt).toBeNull();
    expect(updated.label).toBe("Ancien");
  });

  it("échoue sur lien introuvable", async () => {
    const links = repo(null);
    await expect(
      updateChatLink({ links, visualTemplates }, ACTOR, "missing", { expiresAt: "2030-06-01" }),
    ).rejects.toThrow(/introuvable/);
  });

  it("échoue sans champ modifiable", async () => {
    const links = repo(linkRow(null));
    await expect(updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {})).rejects.toThrow();
  });

  it("refuse un libellé trop long", async () => {
    const links = repo(linkRow(null));
    await expect(
      updateChatLink({ links, visualTemplates }, ACTOR, "link-1", { label: "x".repeat(121) }),
    ).rejects.toThrow(/120/);
  });

  it("active et désactive explicitement le lien", async () => {
    const links = repo({ ...linkRow(null), actif: false });
    const updated = await updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
      actif: true,
    });
    expect(updated.actif).toBe(true);
    await expect(
      updateChatLink({ links, visualTemplates }, ACTOR, "link-1", { actif: "oui" }),
    ).rejects.toThrow(/activation/i);
  });

  it("bascule vers un fournisseur/modèle explicite", async () => {
    const providers = memoryAiProviderRepository();
    const models = memoryAiModelRepository();
    const sealed = sealAiKey("sk-test-1234");
    const provider = await providers.repo.create("org-1", {
      label: "OpenAI",
      preset: "openai",
      dialect: "openai",
      baseUrl: "https://api.openai.com/v1",
      sealedKey: sealed,
      apiKeyHint: sealed.hint,
      defaultModel: "gpt-4o-mini",
      createdBy: null,
    });
    await models.repo.create("org-1", provider.id, {
      modelId: "gpt-4o-mini",
      source: "manual",
      createdBy: null,
    });
    const links = repo(linkRow(null));
    const updated = await updateChatLink(
      {
        links,
        visualTemplates,
        aiProviders: providers.repo,
        aiModels: models.repo,
      },
      ACTOR,
      "link-1",
      { aiProviderId: provider.id, aiModel: "gpt-4o-mini" },
    );
    expect(updated.aiProviderId).toBe(provider.id);
    expect(updated.aiModel).toBe("gpt-4o-mini");
  });

  it("revient à l'héritage avec null/null", async () => {
    const links = repo({
      ...linkRow(null),
      aiProviderId: "provider-1",
      aiModel: "gpt-4o-mini",
    });
    const updated = await updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
      aiProviderId: null,
      aiModel: null,
    });
    expect(updated.aiProviderId).toBeNull();
    expect(updated.aiModel).toBeNull();
  });

  it("refuse une paire incomplète", async () => {
    const links = repo(linkRow(null));
    await expect(
      updateChatLink({ links, visualTemplates }, ACTOR, "link-1", { aiModel: "gpt-4o-mini" }),
    ).rejects.toThrow(/ensemble/);
  });

  it("refuse un fournisseur d'une autre organisation", async () => {
    const providers = memoryAiProviderRepository();
    const models = memoryAiModelRepository();
    const sealed = sealAiKey("sk-test-1234");
    const provider = await providers.repo.create("org-2", {
      label: "Autre",
      preset: "openai",
      dialect: "openai",
      baseUrl: "https://api.openai.com/v1",
      sealedKey: sealed,
      apiKeyHint: sealed.hint,
      defaultModel: null,
      createdBy: null,
    });
    await models.repo.create("org-2", provider.id, {
      modelId: "gpt-4o-mini",
      source: "manual",
      createdBy: null,
    });
    const links = repo(linkRow(null));
    await expect(
      updateChatLink(
        {
          links,
          visualTemplates,
          aiProviders: providers.repo,
          aiModels: models.repo,
        },
        ACTOR,
        "link-1",
        { aiProviderId: provider.id, aiModel: "gpt-4o-mini" },
      ),
    ).rejects.toThrow(/introuvable/);
  });
});

describe("updateChatLink — découplage sources / identification", () => {
  function repo(current: ChatLink | null) {
    return {
      findById: async () => current,
      findByTokenHash: async () => null,
      list: async () => [],
      create: async () => linkRow(null),
      recordVisit: async () => undefined,
      getTokenEnc: async () => null,
      setLinkToken: async () => null,
      updateDetails: vi.fn(
        async (
          _organizationId: string,
          _id: string,
          patch: Parameters<ChatLinkRepository["updateDetails"]>[2],
        ) => (current === null ? null : { ...current, ...patch }),
      ),
      delete: async () => false,
    } satisfies ChatLinkRepository;
  }

  it("enregistre les sources sans transmettre ni exiger le profil d'un lien historique", async () => {
    const current: ChatLink = {
      ...linkRow(null),
      identificationMode: "registered",
      profileModelId: null,
      registrationRequiresApproval: true,
      registrationTwoFactorRequired: true,
    };
    const links = repo(current);
    const configs = {
      currentForLink: async () => null,
      findById: async () => null,
      listVersions: async () => [],
      createVersion: vi.fn(async (...args: unknown[]) => {
        const input = args[2] as { informationSources?: unknown };
        return {
          ...input,
          collectionMode: "ai",
          organizationId: "org-1",
          chatLinkId: "link-1",
          createdBy: "admin-1",
          id: "cfg-2",
          version: 2,
          createdAt: new Date(0).toISOString(),
        };
      }),
    } as never;
    const updated = await updateChatLink({ links, visualTemplates, configs }, ACTOR, "link-1", {
      config: {
        mission: "inform",
        informationSources: {
          dataSources: { models: { commandes: { enabled: true, mode: "all", ficheIds: [] } } },
        },
        behaviorMode: "expert",
        systemPrompt: "Informe.",
        simple: {
          role: "assistant",
          objective: "informer",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        },
        fiches: [],
      },
    });
    expect(updated.currentConfigId).toBe("cfg-2");
    expect(updated.profileModelId).toBeNull();
    expect(updated.registrationRequiresApproval).toBe(true);
    expect(updated.registrationTwoFactorRequired).toBe(true);
    const patch = links.updateDetails.mock.calls[0]?.[2];
    expect(patch).not.toHaveProperty("profileModelId");
    expect(patch).not.toHaveProperty("registrationRequiresApproval");
    expect(patch).not.toHaveProperty("registrationTwoFactorRequired");
  });

  it("M04 : la politique 2FA seule peut protéger un lien historique sans changer le modèle", async () => {
    const current: ChatLink = {
      ...linkRow(null),
      identificationMode: "registered",
      profileModelId: null,
      registrationTwoFactorRequired: false,
    };
    const links = repo(current);
    const updated = await updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
      registrationTwoFactorRequired: true,
    });
    expect(updated.registrationTwoFactorRequired).toBe(true);
    expect(updated.profileModelId).toBeNull();
    expect(links.updateDetails.mock.calls[0]?.[2]).not.toHaveProperty("profileModelId");
    await expect(
      updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
        registrationTwoFactorRequired: "false",
      }),
    ).rejects.toThrow(/2FA invalide/);
  });

  it("refuse toujours l'activation du mode inscrit sans modèle de profil", async () => {
    const links = repo(linkRow(null));
    await expect(
      updateChatLink({ links, visualTemplates }, ACTOR, "link-1", {
        channels: { page: { identificationMode: "registered" } },
      }),
    ).rejects.toThrow(/modèle de fiches de profil/);
    expect(links.updateDetails).not.toHaveBeenCalled();
  });
});
