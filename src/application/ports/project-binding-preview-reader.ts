/** Metadata of native defaults only, never a business view, mapping or data payload.
 * Read by resolved template version, not by an opaque bundle reference. */
export type BindingDefaultFact = Readonly<{
  templateVersionId: string;
  contractKey: string;
  surface: "page" | "widget" | null;
  provider: "fiche_model" | "business_view";
  fingerprint: string;
}>;
export interface ProjectBindingPreviewReader {
  listDefaults(
    organizationId: string,
    versionIds: readonly string[],
  ): Promise<readonly BindingDefaultFact[]>;
}
