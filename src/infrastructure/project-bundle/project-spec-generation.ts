import type { Pool } from "pg";
import type { Actor } from "@/application/actor";
import {
  type GenerateProjectSpecInput,
  generateProjectSpec,
  type ProjectSpecGenerationDependencies,
} from "@/application/use-cases/project-bundle/generate-project-spec";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import type { ProjectSpecGenerationResult } from "@/domain/project-bundle/spec-generation";
import type { ProgressObserver } from "@/domain/project-creation-progress";
import { executeProjectAiAttemptWithPool } from "@/infrastructure/ai/project-ai-execution";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectCreationRevisionStore } from "@/infrastructure/db/project-creation-revision-store";
import { pgProjectSpecGenerationStore } from "@/infrastructure/db/project-spec-generation-store";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { projectPreviewDependencies } from "./preview-dependencies";

export function pgProjectSpecGenerationDependencies(
  pool: Pool,
  observe?: ProgressObserver,
): ProjectSpecGenerationDependencies {
  const progress = observe ? { observe } : {};
  return {
    ...progress,
    revisions: pgProjectCreationRevisionStore(pool),
    inventory: {
      chatViewsEnabled: process.env.ONIR_BUSINESS_VIEW_CHAT === "true",
      templates: pgProjectTemplateCatalogReader(pool),
      models: pgFicheCollecteRepository(pool, { bypassCache: true }),
      views: pgBusinessViewRepository(pool),
    },
    store: pgProjectSpecGenerationStore(pool),
    executeAi: (input) => executeProjectAiAttemptWithPool(pool, input),
    preview: (actor, text) =>
      previewProjectResolution(
        { ...projectPreviewDependencies(true, pool), ...progress },
        actor,
        text,
      ),
  };
}

export async function generateProjectSpecWithPool(
  pool: Pool,
  actor: Actor,
  input: GenerateProjectSpecInput,
): Promise<ProjectSpecGenerationResult> {
  return generateProjectSpec(pgProjectSpecGenerationDependencies(pool), actor, input);
}
