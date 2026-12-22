import type { Pool } from "pg";
import {
  type BusinessViewScopeInput,
  loadBusinessViewCatalog,
} from "@/application/use-cases/business-views/catalog-loader";
import type { TemplateDataDependencies } from "@/application/use-cases/visual-templates/load-template-data";
import { pgBusinessViewAttachmentRepository } from "./business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "./business-views/business-view-repository";
import { pgBusinessViewExecutor } from "./business-views/readonly-executor";
import { pgFicheCollecteRepository } from "./fiche-collecte-repository";
import { pgTemplateDataAuditRepository } from "./template-data-audit-repository";
import {
  pgTemplateFicheBindingRepository,
  pgTemplateFicheReader,
} from "./template-fiche-data-repository";

export async function templateDataDependencies(pool: Pool): Promise<TemplateDataDependencies> {
  return {
    audit: pgTemplateDataAuditRepository(pool),
    fiches: {
      bindings: pgTemplateFicheBindingRepository(pool),
      models: pgFicheCollecteRepository(pool),
      reader: pgTemplateFicheReader(pool),
    },
    businessViews: {
      attachments: pgBusinessViewAttachmentRepository(pool),
      views: pgBusinessViewRepository(pool),
      executor: pgBusinessViewExecutor(pool),
      loadCatalog: async (organizationId: string, scope: BusinessViewScopeInput) =>
        (await loadBusinessViewCatalog(pool, organizationId, scope)).catalog,
    },
  };
}

export async function tryTemplateDataDependencies(
  pool: Pool,
): Promise<TemplateDataDependencies | undefined> {
  try {
    return await templateDataDependencies(pool);
  } catch {
    return undefined;
  }
}
