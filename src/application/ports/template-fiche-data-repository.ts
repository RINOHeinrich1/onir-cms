import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import type { TemplateFicheRow } from "@/domain/template-fiche-mapping";
export interface TemplateFicheBindingRepository {
  findPublished(scope: TemplateFicheBindingScope): Promise<TemplateFicheBinding | null>;
}
/** Port en lecture seule : ID stable, tenant, lien autorisé et limite en base. */
export interface TemplateFicheReader {
  list(input: {
    organizationId: string;
    linkId: string;
    modelId: string;
    modelVersion: number;
    limit: number;
  }): Promise<TemplateFicheRow[]>;
}
