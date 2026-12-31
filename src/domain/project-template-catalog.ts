import {
  TEMPLATE_CAPABILITIES,
  TEMPLATE_HOST_PROTOCOL,
  TEMPLATE_IDENTIFICATION_MODES,
  type TemplateCapability,
  type TemplateIdentificationMode,
  type TemplateManifest,
  validateTemplateManifest,
} from "@/domain/entities/visual-template";
import type { ProjectTemplateResolution } from "@/domain/project-bundle/contracts";
import { TEMPLATE_PARAM_TYPES, type TemplateParamType } from "@/domain/template-params";
import {
  isCatalogText,
  type TemplateRecommendation,
  validateTemplateRecommendation,
} from "@/domain/template-recommendation";

export type CatalogIdentity = { publisherId: string; key: string; version: string };
export type KnownTemplateDescriptor = CatalogIdentity & {
  name: string;
  description: string;
  recommendation?: TemplateRecommendation;
};
export type CatalogRevision = KnownTemplateDescriptor & { revision: number; active: boolean };
export type CatalogPublication = KnownTemplateDescriptor & {
  expectedRevision: number;
  active: boolean;
};

export type CatalogCriteria = {
  surface: "page" | "widget";
  identificationMode: TemplateIdentificationMode;
  requiredCapabilities: TemplateCapability[];
  requiredParams?: { key: string; type: TemplateParamType }[];
  requiredContracts: { key: string; version: number; provider: "fiche_model" | "business_view" }[];
};

/** ADR-0103: an untested release remains eligible. This check alone never
 * certifies the manifest, the package or compatibility with a given project. */
export function permitsProjectTemplateUse(status: string | null): boolean {
  return status === "ok" || status === "unknown";
}

export type ImportedCatalogVersion = {
  templateId: string;
  versionId: string;
  key: string;
  name: string;
  description: string;
  ownerOrganizationId: string | null;
  assigned: boolean;
  templateDisabled: boolean;
  versionDisabled: boolean;
  version: string;
  hostProtocol: string;
  mode: string;
  trustLevel: string;
  entry: string;
  integrity: string;
  healthStatus: string;
  manifest: unknown;
  manifestSha256: string;
};

type Status = Pick<
  ProjectTemplateResolution,
  "knowledge" | "availability" | "compatibility" | "installationAllowed"
>;
export type ProjectTemplateCatalogEntry = CatalogIdentity &
  Status & {
    origin: "platform" | "organization";
    templateId: string | null;
    versionId: string | null;
    manifestSha256: string | null;
    name: string;
    description: string;
    recommendation: TemplateRecommendation | null;
    catalogRevision: number | null;
    healthStatus: "ok" | "error" | "unknown" | null;
    technical: {
      surfaces: ("page" | "widget")[];
      capabilities: TemplateCapability[];
      params: { key: string; type: TemplateParamType }[];
      identificationModes: TemplateIdentificationMode[];
      contracts: { key: string; version: number; provider: "fiche_model" | "business_view" }[];
    } | null;
    selectable: boolean;
    diagnostics: string[];
  };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
const KEY = /^[a-z][a-z0-9-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-.]+)?$/;
const CONTRACT_KEY = /^[a-z][a-z0-9_]{1,40}$/;
const PUBLICATION_KEYS = new Set([
  "publisherId",
  "key",
  "version",
  "name",
  "description",
  "recommendation",
  "expectedRevision",
  "active",
]);

export function parseCatalogPublication(raw: unknown): CatalogPublication | null {
  if (!record(raw) || Object.keys(raw).some((key) => !PUBLICATION_KEYS.has(key))) return null;
  const { publisherId, key, version, name, description, expectedRevision, active } = raw;
  if (
    !isCatalogText(publisherId) ||
    !isCatalogText(key) ||
    !KEY.test(key) ||
    !isCatalogText(version, 80) ||
    !VERSION.test(version) ||
    !isCatalogText(name) ||
    !(description === "" || isCatalogText(description, 1000)) ||
    typeof expectedRevision !== "number" ||
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision >= 2147483647 ||
    typeof active !== "boolean" ||
    (!active && expectedRevision === 0)
  )
    return null;
  const recommendation = validateTemplateRecommendation(raw.recommendation);
  if (!recommendation.ok) return null;
  return {
    publisherId,
    key,
    version,
    name,
    description,
    expectedRevision,
    active,
    ...(recommendation.value === undefined ? {} : { recommendation: recommendation.value }),
  };
}

/** Strict, bounded criteria. A recommendation label is never a hard requirement. */
export function parseCatalogCriteria(raw: unknown): CatalogCriteria | null {
  if (
    !record(raw) ||
    Object.keys(raw).some(
      (k) =>
        ![
          "surface",
          "identificationMode",
          "requiredCapabilities",
          "requiredParams",
          "requiredContracts",
        ].includes(k),
    )
  )
    return null;
  const { surface, identificationMode, requiredCapabilities, requiredContracts, requiredParams } =
    raw;
  if (
    (surface !== "page" && surface !== "widget") ||
    !(TEMPLATE_IDENTIFICATION_MODES as readonly unknown[]).includes(identificationMode) ||
    !Array.isArray(requiredCapabilities) ||
    requiredCapabilities.length > TEMPLATE_CAPABILITIES.length ||
    !requiredCapabilities.every((v) => (TEMPLATE_CAPABILITIES as readonly unknown[]).includes(v)) ||
    new Set(requiredCapabilities).size !== requiredCapabilities.length ||
    !Array.isArray(requiredContracts) ||
    requiredContracts.length > 20
  )
    return null;
  const params: NonNullable<CatalogCriteria["requiredParams"]> = [];
  if (requiredParams !== undefined) {
    if (!Array.isArray(requiredParams) || requiredParams.length > 64) return null;
    const names = new Set<string>();
    for (const param of requiredParams) {
      if (
        !record(param) ||
        Object.keys(param).some((k) => k !== "key" && k !== "type") ||
        !isCatalogText(param.key) ||
        names.has(param.key) ||
        !(TEMPLATE_PARAM_TYPES as readonly unknown[]).includes(param.type)
      )
        return null;
      names.add(param.key);
      params.push({ key: param.key, type: param.type as TemplateParamType });
    }
  }
  const contracts: CatalogCriteria["requiredContracts"] = [];
  const keys = new Set<string>();
  for (const item of requiredContracts) {
    if (
      !record(item) ||
      Object.keys(item).some((k) => !["key", "version", "provider"].includes(k)) ||
      typeof item.key !== "string" ||
      !CONTRACT_KEY.test(item.key) ||
      keys.has(item.key) ||
      typeof item.version !== "number" ||
      !Number.isInteger(item.version) ||
      item.version < 1 ||
      item.version > 1000 ||
      (item.provider !== "fiche_model" && item.provider !== "business_view")
    )
      return null;
    keys.add(item.key);
    contracts.push({ key: item.key, version: item.version, provider: item.provider });
  }
  return {
    surface,
    identificationMode: identificationMode as TemplateIdentificationMode,
    requiredCapabilities: [...requiredCapabilities] as TemplateCapability[],
    requiredParams: params,
    requiredContracts: contracts,
  };
}

/** Stored manifests are normalized by import (dataContracts, not raw data).
 * Revalidate their shape for the recommendation projection only; NEVER rewrite
 * the stored document or its digest. Older invalid shapes remain manual-only. */
export function validatedCatalogManifest(row: ImportedCatalogVersion): TemplateManifest | null {
  if (!record(row.manifest)) return null;
  const source = row.manifest;
  if (
    !record(source.ui) ||
    source.ui.mode !== row.mode ||
    !record(source.publisher) ||
    source.publisher.trustLevel !== row.trustLevel ||
    !Array.isArray(source.dataContracts)
  )
    return null;
  const { dataContracts, ...raw } = source;
  const validated = validateTemplateManifest(
    {
      ...raw,
      ...(Array.isArray(dataContracts) && dataContracts.length
        ? { data: { contracts: dataContracts } }
        : {}),
    },
    { organizationTemplate: row.ownerOrganizationId !== null },
  );
  if (
    !validated.ok ||
    validated.value.id !== row.key ||
    validated.value.version !== row.version ||
    !isCatalogText(validated.value.publisher.id) ||
    validated.value.ui.mode !== row.mode ||
    validated.value.publisher.trustLevel !== row.trustLevel ||
    validated.value.ui.entry !== row.entry ||
    validated.value.ui.integrity !== row.integrity
  )
    return null;
  return validated.value;
}

function technicalOf(
  manifest: TemplateManifest,
): NonNullable<ProjectTemplateCatalogEntry["technical"]> {
  return {
    surfaces: manifest.ui.widget === undefined ? ["page"] : ["page", "widget"],
    capabilities: [...manifest.capabilities],
    params: manifest.params.map((p) => ({ key: p.key, type: p.type })),
    identificationModes: [...(manifest.identificationModes ?? [])],
    contracts: manifest.dataContracts.map((c) => ({
      key: c.key,
      version: c.version,
      provider: c.provider ?? "fiche_model",
    })),
  };
}

/** Pure preflight only. No ranking, installation, provider call or provisioning.
 * Recheck the real manifest and local authorization again in the later resolver. */
export function projectTemplateCatalog(input: {
  organizationId: string;
  canInstall: boolean;
  canCreate: boolean;
  imported: readonly ImportedCatalogVersion[];
  known: readonly CatalogRevision[];
  criteria?: CatalogCriteria;
}): ProjectTemplateCatalogEntry[] {
  const versions = input.imported.filter(
    (row) => row.ownerOrganizationId === null || row.ownerOrganizationId === input.organizationId,
  );
  const entries: ProjectTemplateCatalogEntry[] = versions.map((row) => {
    const manifest = validatedCatalogManifest(row);
    const technical = manifest ? technicalOf(manifest) : null;
    const diagnostics: string[] = [];
    if (!manifest || !technical) diagnostics.push("manifest_invalid");
    if (row.templateDisabled) diagnostics.push("template_disabled");
    if (row.versionDisabled) diagnostics.push("version_disabled");
    if (row.hostProtocol !== TEMPLATE_HOST_PROTOCOL) diagnostics.push("host_protocol_incompatible");
    if (!permitsProjectTemplateUse(row.healthStatus))
      diagnostics.push(
        row.healthStatus === "error" ? "version_health_error" : "version_health_invalid",
      );
    if (technical && input.criteria) {
      const c = input.criteria;
      if (!technical.surfaces.includes(c.surface)) diagnostics.push("surface_unsupported");
      // Registered support is page-only. Conservative custom-interface preflight;
      // host gates/fallbacks continue to operate in the existing manual flow.
      if (
        (c.identificationMode === "registered" && c.surface !== "page") ||
        !technical.identificationModes.includes(c.identificationMode)
      )
        diagnostics.push("identification_unsupported");
      if (
        (c.requiredParams ?? []).some(
          (wanted) =>
            !technical.params.some(
              (actual) => actual.key === wanted.key && actual.type === wanted.type,
            ),
        )
      )
        diagnostics.push("parameter_missing");
      if (c.requiredCapabilities.some((cap) => !technical.capabilities.includes(cap)))
        diagnostics.push("capability_missing");
      if (
        c.requiredContracts.some(
          (wanted) =>
            !technical.contracts.some(
              (actual) =>
                actual.key === wanted.key &&
                actual.version === wanted.version &&
                actual.provider === wanted.provider,
            ),
        )
      )
        diagnostics.push("data_contract_missing");
    }
    const compatibility = diagnostics.length
      ? "incompatible"
      : input.criteria === undefined
        ? "unknown"
        : "compatible";
    if (row.healthStatus === "unknown") diagnostics.push("version_health_unknown");
    if (input.criteria === undefined) diagnostics.push("criteria_required");
    const availability = row.assigned
      ? "installed"
      : row.templateDisabled
        ? "unavailable"
        : "available";
    if (availability === "available" && !input.canInstall)
      diagnostics.push("installation_permission_required");
    return {
      publisherId: manifest?.publisher.id ?? "",
      key: row.key,
      version: row.version,
      origin: row.ownerOrganizationId === null ? "platform" : "organization",
      templateId: row.templateId,
      versionId: row.versionId,
      name: manifest?.name ?? row.name,
      description: manifest?.description ?? row.description,
      recommendation: manifest?.recommendation ?? null,
      manifestSha256: manifest ? row.manifestSha256 : null,
      catalogRevision: null,
      healthStatus:
        row.healthStatus === "ok" || row.healthStatus === "error" ? row.healthStatus : "unknown",
      technical,
      knowledge: manifest ? "verified_manifest" : "unresolved",
      availability,
      compatibility,
      installationAllowed:
        availability === "available" && input.canInstall && compatibility !== "incompatible",
      selectable: availability === "installed" && compatibility === "compatible" && input.canCreate,
      diagnostics,
    };
  });

  // Known descriptors are platform-only and never stand in for a private package.
  // An exact imported platform version wins, even if disabled or unhealthy.
  const platform = entries.filter((e) => e.origin === "platform");
  for (const descriptor of input.known) {
    if (!descriptor.active) continue;
    const exactVersion = platform.find(
      (e) => e.key === descriptor.key && e.version === descriptor.version,
    );
    if (exactVersion && exactVersion.publisherId === descriptor.publisherId) continue;
    const collision =
      exactVersion !== undefined ||
      platform.some((e) => e.key === descriptor.key && e.publisherId !== descriptor.publisherId);
    entries.push({
      publisherId: descriptor.publisherId,
      key: descriptor.key,
      version: descriptor.version,
      origin: "platform",
      templateId: null,
      versionId: null,
      name: descriptor.name,
      description: descriptor.description,
      recommendation: descriptor.recommendation ?? null,
      manifestSha256: null,
      catalogRevision: descriptor.revision,
      healthStatus: null,
      technical: null,
      knowledge: "descriptive_only",
      availability: collision ? "unavailable" : "known_without_package",
      compatibility: collision ? "incompatible" : "unknown",
      installationAllowed: false,
      selectable: false,
      diagnostics: [collision ? "platform_identity_conflict" : "package_required"],
    });
  }
  return entries.sort((a, b) => {
    const keyA = JSON.stringify([a.origin, a.publisherId, a.key, a.version, a.templateId]);
    const keyB = JSON.stringify([b.origin, b.publisherId, b.key, b.version, b.templateId]);
    return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
  });
}
