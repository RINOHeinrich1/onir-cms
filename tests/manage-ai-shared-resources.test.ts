import { describe, expect, it } from "vitest";
import { ForbiddenError } from "@/application/errors";
import type { AiProviderRepository } from "@/application/ports/ai-provider-repository";
import type { AiUsageRepository } from "@/application/ports/ai-usage-repository";
import {
  archiveAiProvider,
  updateAiProvider,
} from "@/application/use-cases/ai/manage-ai-providers";
import { deleteAiCluster, updateAiCluster } from "@/application/use-cases/ai/manage-ai-usage";
import type { AiProvider } from "@/domain/entities/ai-provider";
import type { AiCluster } from "@/domain/entities/ai-usage";
import { memoryAiProviderRepository, testActor } from "./helpers/ai-provider-memory";

const sharedProvider: AiProvider = {
  id: "provider-shared",
  organizationId: "org-owner",
  label: "Fournisseur du super-admin",
  preset: "openai",
  dialect: "openai",
  baseUrl: "https://api.openai.com/v1",
  apiKeyHint: "••••1234",
  defaultModel: "gpt-4o-mini",
  reasoningProfile: "auto",
  archivedAt: null,
  lastTestAt: null,
  lastTestOk: null,
  lastTestError: "",
  createdBy: "owner",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

const sharedCluster: AiCluster = {
  id: "cluster-shared",
  organizationId: "org-owner",
  label: "Cluster du super-admin",
  description: "",
  actif: true,
  members: [],
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

function sharedProviderDeps() {
  const memory = memoryAiProviderRepository();
  const providers: AiProviderRepository = {
    ...memory.repo,
    findById: async () => sharedProvider,
  };
  return { providers };
}

function sharedClusterDeps() {
  const usage = {
    findCluster: async () => sharedCluster,
    listClusters: async () => [sharedCluster],
    listDefaults: async () => [],
    updateCluster: async () => {
      throw new Error("updateCluster ne doit pas être appelé sur une ressource partagée");
    },
    deleteCluster: async () => {
      throw new Error("deleteCluster ne doit pas être appelé sur une ressource partagée");
    },
  } as unknown as AiUsageRepository;

  return {
    usage,
    providers: {} as never,
    models: {} as never,
  };
}

describe("ressources IA partagées — lecture seule", () => {
  it("refuse la modification d’un fournisseur partagé", async () => {
    await expect(
      updateAiProvider(sharedProviderDeps(), testActor, sharedProvider.id, {
        label: "Renommé par le bénéficiaire",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuse l’archivage d’un fournisseur partagé", async () => {
    await expect(
      archiveAiProvider(sharedProviderDeps(), testActor, sharedProvider.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuse la modification d’un cluster partagé", async () => {
    await expect(
      updateAiCluster(sharedClusterDeps(), testActor, sharedCluster.id, {
        label: "Renommé par le bénéficiaire",
        members: [{ providerId: "provider-1", model: "model-1", enabled: true }],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuse la suppression d’un cluster partagé", async () => {
    await expect(
      deleteAiCluster(sharedClusterDeps(), testActor, sharedCluster.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
