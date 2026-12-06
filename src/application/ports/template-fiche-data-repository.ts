import type { TemplateFicheCondition } from "@/domain/template-fiche-conditions";
import type { TemplateFicheBinding, TemplateFicheBindingScope } from "@/domain/template-fiche-data";
import type { TemplateFicheRow } from "@/domain/template-fiche-mapping";
export interface TemplateFicheBindingRepository {
  findPublished(scope: TemplateFicheBindingScope): Promise<TemplateFicheBinding | null>;
  listPublished(
    organizationId: string,
    templateVersionId: string,
    linkId: string | null,
    surface: "page" | "widget" | null,
  ): Promise<TemplateFicheBinding[]>;
  upsert(input: {
    scope: TemplateFicheBindingScope;
    mode: "fiche_model" | "disabled";
    modelId: string | null;
    modelVersion: number | null;
    mapping: unknown;
    conditions?: TemplateFicheCondition[];
    maxRows: number | null;
    actorId: string;
    expectedRevision?: number;
  }): Promise<TemplateFicheBinding>;
}
/** Port en lecture seule : ID stable, tenant, lien autorisé et limite en base. */
export interface TemplateFicheReader {
  list(input: {
    organizationId: string;
    linkId: string;
    modelId: string;
    modelVersion: number;
    limit: number;
    conditions?: TemplateFicheCondition[];
  }): Promise<TemplateFicheRow[]>;
}
