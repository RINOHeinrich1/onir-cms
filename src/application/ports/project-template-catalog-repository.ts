import type {
  CatalogPublication,
  CatalogRevision,
  ImportedCatalogVersion,
} from "@/domain/project-template-catalog";

export type ProjectTemplateCatalogReader = {
  listVisibleVersions(organizationId: string): Promise<ImportedCatalogVersion[]>;
  listKnownRevisions(): Promise<CatalogRevision[]>;
};
export type ProjectTemplateCatalogWriter = {
  appendRevision(publication: CatalogPublication, actorId: string): Promise<CatalogRevision | null>;
};
