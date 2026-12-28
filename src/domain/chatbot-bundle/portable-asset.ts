export type PortableAssetDeclaration = {
  ref: string;
  kind: "template_package" | "template_param" | "fiche_resource";
  fileName: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  customExtension?: string;
  archivePath?: string;
};
