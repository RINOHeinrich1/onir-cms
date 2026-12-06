import type { Pool } from "pg";
import type { TemplateDataDependencies } from "@/application/use-cases/visual-templates/load-template-data";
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
