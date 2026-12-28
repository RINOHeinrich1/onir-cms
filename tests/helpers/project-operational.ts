import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";
import { resolutionFixture } from "./project-resolution";

export const assetParams = [
  { key: "title", label: "Titre", type: "string", default: "Bienvenue" },
  { key: "logo", label: "Logo", type: "image", default: "" },
  { key: "banner", label: "Bannière", type: "image", default: "" },
];

// JSON fixture intentionally mutable. No real endpoint, credential or content.
export function operationalFixture(key = "catalog-test") {
  const b = JSON.parse(JSON.stringify(resolutionFixture(key)));
  const s = b.spec;
  s.project.ai = { mode: "preferred", preset: "deepseek", model: "deepseek-flash", required: true };
  const model = structuredClone(rich.spec.dependencies.models[1]);
  const version = structuredClone(
    rich.spec.dependencies.modelVersions.find((v) => v.modelRef === model?.ref),
  );
  const snapshot = structuredClone(rich.spec.project.config.fiches[0]);
  const hook = structuredClone(rich.spec.webhooks[0]);
  if (!model || !version || !snapshot || !hook) throw Error("missing operational fixture");
  Object.assign(model, {
    ownershipPolicy: "shared",
    scope: { mode: "global" },
    defaultScope: { mode: "global" },
  });
  s.dependencies.models = [model];
  s.dependencies.modelVersions = [version];
  s.project.config.mission = "hybrid";
  s.project.config.fiches = [snapshot];
  hook.enabledRequested = true;
  s.webhooks = [hook];
  s.dependencies.secrets = structuredClone(rich.spec.dependencies.secrets);
  s.project.channels.page.params = {
    title: "Bienvenue",
    logo: { $asset: "logo-png" },
    banner: { $asset: "logo-png" },
  };
  s.dependencies.assets = [
    {
      ref: "logo-png",
      kind: "template_param",
      fileName: "PRIVATE_FILENAME_C2D.png",
      mime: "image/png",
      sizeBytes: 123,
      sha256: "a".repeat(64),
      archivePath: "assets/logo.png",
    },
  ];
  return b;
}

export function addPackage(b: ReturnType<typeof operationalFixture>) {
  b.spec.dependencies.templates[0].packageAssetRef = "package-file";
  b.spec.dependencies.assets.push({
    ref: "package-file",
    kind: "template_package",
    fileName: "template.zip",
    mime: "application/zip",
    sizeBytes: 100,
    sha256: "b".repeat(64),
  });
}
