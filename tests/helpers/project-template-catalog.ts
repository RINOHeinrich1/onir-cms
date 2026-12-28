import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { validateTemplateManifest } from "@/domain/entities/visual-template";
import type { ImportedCatalogVersion } from "@/domain/project-template-catalog";
import { packageManifestDigest } from "@/infrastructure/chatbot-bundle/verify-template-package";

export const ENTRY =
  "customElements.define('onir-template-catalog', class extends HTMLElement {});";
export const recommendation = {
  scope: "generalist",
  orientations: ["assistant", "website", "business-monitoring"],
  useCases: ["Catalogue produits", "Suivi de l’activité"],
} as const;

export function catalogManifest(key = "catalog-test", extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    kind: "template",
    id: key,
    name: "Template générique",
    description: "Interface personnalisable",
    version: "1.0.0",
    publisher: { id: "onirtech", name: "ONIRTECH", trustLevel: "official" },
    compatibility: { hostProtocol: "onirtech.template-host.v1" },
    ui: {
      mode: "web-component",
      entry: "index.js",
      element: "onir-template-catalog",
      integrity: `sha256-${createHash("sha256").update(ENTRY).digest("base64")}`,
      shadowDom: "open",
    },
    capabilities: ["messages", "theme", "data"],
    identificationModes: ["anonymous", "registered"],
    network: [],
    params: [{ key: "title", label: "Titre", type: "string", default: "Bienvenue" }],
    data: {
      contracts: [
        {
          key: "sales",
          label: "Ventes",
          version: 1,
          provider: "business_view",
          schema: {
            type: "object",
            properties: { total: { type: "number" } },
            required: ["total"],
          },
        },
      ],
    },
    ...extra,
  };
}

export function catalogArchive(key: string, extra: Record<string, unknown> = {}) {
  return Buffer.from(
    zipSync({
      "onirtech.template.json": strToU8(JSON.stringify(catalogManifest(key, extra))),
      "index.js": strToU8(ENTRY),
    }),
  );
}

export function importedRow(
  key = "catalog-test",
  overrides: Partial<ImportedCatalogVersion> = {},
  extra: Record<string, unknown> = {},
): ImportedCatalogVersion {
  const validated = validateTemplateManifest(catalogManifest(key, extra), {
    organizationTemplate: overrides.ownerOrganizationId != null,
  });
  if (!validated.ok) throw new Error(JSON.stringify(validated.errors));
  const manifest = validated.value;
  return {
    key,
    templateId: `${key}-id`,
    versionId: `${key}-v1`,
    name: manifest.name,
    description: manifest.description,
    version: manifest.version,
    ownerOrganizationId: null,
    assigned: true,
    templateDisabled: false,
    versionDisabled: false,
    hostProtocol: manifest.compatibility.hostProtocol,
    mode: manifest.ui.mode,
    trustLevel: manifest.publisher.trustLevel,
    entry: manifest.ui.entry,
    integrity: manifest.ui.integrity,
    healthStatus: "ok",
    manifest,
    manifestSha256: packageManifestDigest(manifest),
    ...overrides,
  };
}
