import { type Actor, actorCan } from "@/application/actor";
import { listAiProviders } from "@/application/use-cases/ai/manage-ai-providers";
import { listAppUsers } from "@/application/use-cases/app-users/list-app-users";
import { listConfidentialites } from "@/application/use-cases/confidentialites/manage-confidentialites";
import { listVisualTemplates } from "@/application/use-cases/visual-templates/manage-visual-templates";
import type {
  AiProviderOption,
  AppUserOption,
  ConfidentialiteOption,
  VisualTemplateOption,
} from "@/components/links/types";
import { resolveTemplateSupportedUsecase } from "@/domain/entities/visual-template";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";

export type ChatbotFormOptions = {
  appUsers: AppUserOption[];
  confidentialites: ConfidentialiteOption[];
  visualTemplates: VisualTemplateOption[];
  aiProviders: AiProviderOption[];
  canAssignAi: boolean;
};

/** Options partagées par les pages dédiées création / brouillon / modification. */
export async function loadChatbotFormOptions(actor: Actor): Promise<ChatbotFormOptions> {
  const pool = getPool();
  const visualTemplateRepo = pgVisualTemplateRepository(pool);
  const [appUsers, confidentialites, visualTemplates, aiProviders] = await Promise.all([
    listAppUsers({ appUsers: pgAppUserRepository(pool) }, actor),
    listConfidentialites({ confidentialites: pgConfidentialiteRepository(pool) }, actor),
    listVisualTemplates({ templates: visualTemplateRepo }, actor),
    listAiProviders({ providers: pgAiProviderRepository(pool) }, actor),
  ]);

  return {
    appUsers,
    confidentialites: confidentialites
      .filter((item) => item.actif)
      .map((item) => ({ id: item.id, titre: item.titre })),
    visualTemplates: await Promise.all(
      visualTemplates.map(async (item) => ({
        id: item.id,
        key: item.key,
        name: item.name,
        versions: (await visualTemplateRepo.listVersions(item.id)).map((version) => ({
          version: version.version,
          params: version.manifest.params,
          supportedUsecase: resolveTemplateSupportedUsecase(version.manifest),
          capabilities: version.manifest.capabilities,
          identificationModes: version.manifest.identificationModes ?? ["contact", "anonymous"],
          ...(version.manifest.editor === undefined ? {} : { editor: version.manifest.editor }),
          shadowDom: version.manifest.ui.shadowDom,
          widget: version.manifest.ui.widget?.display ?? null,
          disabled: version.disabledAt !== null,
          healthStatus: version.healthStatus,
        })),
      })),
    ),
    aiProviders: aiProviders.map((provider) => ({
      id: provider.id,
      label: provider.label,
      preset: provider.preset,
      defaultModel: provider.defaultModel,
    })),
    canAssignAi: actorCan(actor, "ai:assign"),
  };
}
