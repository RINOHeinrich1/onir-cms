import { createHash } from "node:crypto";
import { modelDefinitionShape } from "@/application/use-cases/project-bundle/preview-models";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  writeBundleTemplateZip,
  writeProjectZip,
} from "@/infrastructure/archive/chatbot-bundle-zip";
import { contentDigest } from "@/infrastructure/project-bundle/package-evidence";
import { assetParams, operationalFixture } from "./project-operational";
import { resolutionFixture } from "./project-resolution";
import { catalogManifest, ENTRY, importedRow } from "./project-template-catalog";

export const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=",
  "base64",
);
export const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export const manifestExtra = {
  params: assetParams,
  capabilities: ["messages", "theme"],
  data: undefined,
};
export function packageFixture(key: string) {
  const raw = catalogManifest(key, manifestExtra);
  const files = new Map([
    ["onirtech.template.json", Buffer.from(JSON.stringify(raw))],
    ["index.js", Buffer.from(ENTRY)],
  ]);
  const row = importedRow(key, {}, manifestExtra);
  return {
    row,
    files,
    raw,
    evidence: { manifestSha256: row.manifestSha256, contentDigest: contentDigest(files) },
    bytes: writeBundleTemplateZip(files),
  };
}
export function b3Fixture(key = "catalog-test", webhook = false) {
  const bundle = webhook
    ? operationalFixture(key)
    : JSON.parse(JSON.stringify(resolutionFixture(key)));
  const s = bundle.spec;
  s.project.ai = { mode: "preferred", preset: "deepseek", model: "deepseek-flash", required: true };
  s.project.channels.page.params = { title: "Bienvenue", logo: { $asset: "logo-png" } };
  s.dependencies.assets = [
    {
      ref: "logo-png",
      kind: "template_param",
      fileName: "PRIVATE_FILENAME_B3.png",
      mime: "image/png",
      sizeBytes: png.length,
      sha256: sha(png),
      archivePath: "assets/logo.png",
    },
  ];
  if (webhook) {
    const model = s.dependencies.models[0];
    const native = validateFicheCollecte({ ...model.definition, ownershipPolicy: "shared" });
    if (!native.ok) throw Error("model fixture invalid");
    Object.assign(model.definition, modelDefinitionShape(native.value));
    const version = s.dependencies.modelVersions[0];
    const historic = validateFicheCollecte({ ...version.definition, ownershipPolicy: "shared" });
    if (!historic.ok) throw Error("history fixture invalid");
    version.definition = modelDefinitionShape(historic.value);
    version.retrievalState = "declared";
  }
  // Do not implicitly inherit legacy wildcard scopes.
  s.project.legacySources.connaissances.enabled = false;
  s.project.legacySources.medias.enabled = false;
  s.project.legacySources.flags.connaissances = false;
  return bundle;
}
export function withPackage(bundle: ReturnType<typeof b3Fixture>, bytes: Buffer) {
  bundle.spec.dependencies.templates[0].packageAssetRef = "package-file";
  bundle.spec.dependencies.assets.push({
    ref: "package-file",
    kind: "template_package",
    fileName: "template.zip",
    mime: "application/zip",
    sizeBytes: bytes.length,
    sha256: sha(bytes),
    archivePath: "templates/template.zip",
  });
}
export function archiveOf(bundle: unknown, files: [string, Buffer][] = [["assets/logo.png", png]]) {
  return writeProjectZip(
    new Map([["project.json", Buffer.from(JSON.stringify(bundle))], ...files]),
  );
}
