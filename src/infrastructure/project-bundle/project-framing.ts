import type { Pool } from "pg";
import type { Actor } from "@/application/actor";
import {
  type FrameProjectBriefInput,
  frameProjectBrief,
  type ProjectFramingDependencies,
} from "@/application/use-cases/project-bundle/frame-project-brief";
import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";
import { executeProjectAiAttemptWithPool } from "@/infrastructure/ai/project-ai-execution";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgProjectAiRepairStore } from "@/infrastructure/db/project-ai-repair-store";
import { pgProjectCreationRevisionStore } from "@/infrastructure/db/project-creation-revision-store";
import { pgProjectFramingStore } from "@/infrastructure/db/project-framing-store";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";

export function pgProjectFramingDependencies(pool: Pool): ProjectFramingDependencies {
  return {
    inventory: {
      chatViewsEnabled: process.env.ONIR_BUSINESS_VIEW_CHAT === "true",
      templates: pgProjectTemplateCatalogReader(pool),
      models: pgFicheCollecteRepository(pool),
      views: pgBusinessViewRepository(pool),
    },
    store: pgProjectFramingStore(pool),
    repairRuns: pgProjectAiRepairStore(pool),
    revisions: pgProjectCreationRevisionStore(pool),
    executeAi: (input) => executeProjectAiAttemptWithPool(pool, input),
  };
}

export async function frameProjectBriefWithPool(
  pool: Pool,
  actor: Actor,
  input: FrameProjectBriefInput,
): Promise<ProjectFramingResult> {
  return frameProjectBrief(pgProjectFramingDependencies(pool), actor, input);
}
