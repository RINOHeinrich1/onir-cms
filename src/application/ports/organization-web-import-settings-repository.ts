/** Réglages du crawler web d'une organisation. */
export type OrganizationWebImportSettings = {
  maxChars: number;
  maxPages: number;
  maxDepth: number;
  maxPageBytes: number;
  timeoutMs: number;
};

export interface OrganizationWebImportSettingsRepository {
  get(organizationId: string): Promise<OrganizationWebImportSettings>;
  set(
    organizationId: string,
    settings: OrganizationWebImportSettings,
    updatedBy: string,
  ): Promise<OrganizationWebImportSettings>;
}
