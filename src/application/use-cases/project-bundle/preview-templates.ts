import { ValidationError } from "@/application/errors";
import { rejectKnownLocalResource } from "@/application/use-cases/chatbot-bundle/export-presentation-assets";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { assertWidgetManifest } from "@/application/use-cases/links/widget-link";
import type {
  TemplateIdentificationMode,
  TemplateManifest,
} from "@/domain/entities/visual-template";
import type {
  ProjectResolutionDiagnostic,
  ProjectSpec,
  ProjectTemplatePreview,
} from "@/domain/project-bundle/contracts";
import {
  type CatalogRevision,
  type ImportedCatalogVersion,
  projectTemplateCatalog,
  validatedCatalogManifest,
} from "@/domain/project-template-catalog";
import {
  normalizeTemplateParamValuesStrict,
  type TemplateParamNode,
  validateTemplateParamValues,
} from "@/domain/template-params";

type AddDiagnostic = (
  code: string,
  path: string,
  kind?: ProjectResolutionDiagnostic["kind"],
) => void;
type Surface = "page" | "widget";
const surfaces = ["page", "widget"] as const;
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Validate portable values against the exact manifest, not its marketing metadata.
 * Asset URLs are synthetic validation-only and are never returned/materialized. */
function checkParams(manifest: TemplateManifest, params: Readonly<Record<string, unknown>>) {
  let pending = false;
  function visit(value: unknown, schema: TemplateParamNode | undefined): unknown {
    if (object(value) && Object.hasOwn(value, "$asset")) {
      if (
        Object.keys(value).length !== 1 ||
        typeof value.$asset !== "string" ||
        (schema?.type !== "image" && schema?.type !== "url")
      )
        throw new Error("asset position");
      pending = true;
      return "https://example.invalid/pending-asset";
    }
    if (Array.isArray(value))
      return value.map((v) => visit(v, schema?.type === "array" ? schema.items : undefined));
    if (object(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, v]) => {
          const child =
            schema?.type === "object" ? schema.properties?.find((p) => p.key === key) : undefined;
          if (!child) throw new Error("unknown parameter property");
          return [key, visit(v, child)];
        }),
      );
    rejectKnownLocalResource(value);
    return value;
  }
  try {
    const projected = Object.fromEntries(
      Object.entries(params).map(([key, value]) => {
        const schema = manifest.params.find((p) => p.key === key);
        if (!schema) throw new Error("unknown parameter");
        return [key, visit(value, schema)];
      }),
    );
    const normalized = normalizeTemplateParamValuesStrict(projected);
    if (!normalized.ok || validateTemplateParamValues(manifest.params, normalized.value).length)
      return "incompatible";
    return pending ? "pending" : "checked";
  } catch {
    return "incompatible";
  }
}

export function previewTemplates(input: {
  spec: ProjectSpec;
  organizationId: string;
  canInstall: boolean;
  imported: readonly ImportedCatalogVersion[];
  known: readonly CatalogRevision[];
  diagnostic: AddDiagnostic;
}) {
  const { spec, organizationId, diagnostic } = input;
  // B2 projection filters private tenants before matching identities. Filter
  // again before accessing rows/manifest to avoid relying on repository scope.
  const imported = input.imported.filter(
    (row) => row.ownerOrganizationId === null || row.ownerOrganizationId === organizationId,
  );
  const entries = projectTemplateCatalog({
    organizationId,
    canInstall: input.canInstall,
    canCreate: true,
    imported,
    known: input.known,
  });
  const result: ProjectTemplatePreview[] = [];
  const observations: unknown[] = [];
  const targets = new Map<string, { manifest: TemplateManifest; versionId: string }>();
  // Internal identity only; an available package is not an installation.
  const structuralTargets = new Map<string, ImportedCatalogVersion>();
  for (const [i, dep] of spec.dependencies.templates.entries()) {
    const path = `/spec/dependencies/templates/${i}`;
    const matching = entries.filter(
      (e) => e.publisherId === dep.publisherId && e.key === dep.key && e.version === dep.version,
    );
    // An exact hash can disambiguate actual packages. Never use a descriptor
    // or a more recent version as a replacement for a mismatched manifest.
    const actual = matching.filter((e) => e.templateId !== null);
    const candidates =
      actual.length && dep.manifestSha256 !== undefined
        ? actual.filter((e) => e.manifestSha256 === dep.manifestSha256)
        : matching;
    const unresolved: ProjectTemplatePreview = {
      ref: dep.ref,
      knowledge: "unresolved",
      availability: "unresolved",
      compatibility: "unknown",
      effectiveVersion: null,
      manifestSha256: null,
      installationAllowed: false,
      origin: null,
      catalogRevision: null,
      channels: [],
    };
    const relevant = surfaces.filter((s) => spec.project.channels[s].templateRef === dep.ref);
    const candidate = candidates.length === 1 ? candidates[0] : undefined;
    if (!candidate) {
      diagnostic(
        actual.length && dep.manifestSha256 !== undefined && !candidates.length
          ? "template_manifest_mismatch"
          : candidates.length > 1
            ? "template_identity_choice_required"
            : "template_version_unresolved",
        path,
        actual.length && dep.manifestSha256 !== undefined && !candidates.length
          ? "blocking"
          : "resolution_required",
      );
      result.push(unresolved);
      observations.push({
        index: i,
        candidates: matching.map((e) => [
          e.origin,
          e.templateId,
          e.versionId,
          e.manifestSha256,
          e.catalogRevision,
          e.availability,
          e.healthStatus,
          e.compatibility,
        ]),
      });
      continue;
    }
    const row = imported.find(
      (r) => r.templateId === candidate.templateId && r.versionId === candidate.versionId,
    );
    const manifest = row ? validatedCatalogManifest(row) : null;
    const preflight: ProjectTemplatePreview = {
      ref: dep.ref,
      knowledge: candidate.knowledge,
      availability: candidate.availability,
      compatibility: candidate.compatibility,
      effectiveVersion: manifest ? candidate.version : null,
      manifestSha256: candidate.manifestSha256,
      installationAllowed: candidate.installationAllowed,
      origin: candidate.origin,
      catalogRevision: candidate.catalogRevision,
      channels: [],
    };
    let incompatible = candidate.compatibility === "incompatible";
    let pending =
      candidate.compatibility === "unknown" && (candidate.healthStatus !== "ok" || !manifest);
    if (incompatible) diagnostic("template_version_incompatible", path, "blocking");
    if (!manifest) {
      diagnostic(
        candidate.availability === "known_without_package"
          ? "template_package_required"
          : "template_manifest_unresolved",
        path,
        incompatible ? "blocking" : "resolution_required",
      );
    } else {
      if (candidate.healthStatus === "unknown") {
        diagnostic("template_health_unknown", path);
        pending = true;
      }
      if (candidate.availability === "available")
        diagnostic(
          candidate.installationAllowed
            ? "template_installation_required"
            : "template_installation_forbidden",
          path,
          candidate.installationAllowed ? "resolution_required" : "blocking",
        );
      if (candidate.availability === "unavailable") {
        incompatible = true;
        diagnostic("template_unavailable", path, "blocking");
      }
    }
    if (dep.packageAssetRef !== undefined) {
      // JSON only: a declared package hash is not evidence of provided bytes.
      pending = true;
      diagnostic("template_package_bytes_required", path);
    }
    if (relevant.length === 0) {
      pending = true;
      diagnostic("template_surface_choice_required", path);
    }
    const channels: { surface: Surface; state: "checked" | "pending" | "incompatible" }[] = [];
    for (const surface of relevant) {
      const c = spec.project.channels[surface];
      const channelPath = `/spec/project/channels/${surface}`;
      if (!manifest) {
        channels.push({ surface, state: "pending" });
        continue;
      }
      // Reuse B2's native host/lifecycle/surface/mode tests, including dormant
      // channels: their future access policy is not silently lost.
      const facts = projectTemplateCatalog({
        organizationId,
        canCreate: true,
        canInstall: input.canInstall,
        imported: row ? [row] : [],
        known: [],
        criteria: {
          surface,
          identificationMode: c.identificationMode as TemplateIdentificationMode,
          requiredCapabilities: [],
          requiredContracts: [],
        },
      });
      let bad = facts[0]?.compatibility === "incompatible" || facts.length !== 1;
      if (bad) diagnostic("template_channel_incompatible", channelPath, "blocking");
      if (surface === "widget") {
        try {
          assertWidgetManifest(manifest);
        } catch (error) {
          if (!(error instanceof ValidationError)) throw error;
          bad = true;
          diagnostic("template_widget_manifest_incompatible", channelPath, "blocking");
        }
      }
      const params = checkParams(manifest, c.params);
      if (params === "incompatible") {
        bad = true;
        diagnostic("template_parameters_incompatible", `${channelPath}/params`, "blocking");
      }
      if (params === "pending") {
        pending = true;
        diagnostic("template_parameter_assets_required", `${channelPath}/params`);
      }
      if (
        surface === "widget" &&
        typeof c.widgetConfig.position === "string" &&
        (!manifest.ui.widget ||
          !(manifest.ui.widget.display.allowedPositions as readonly string[]).includes(
            c.widgetConfig.position,
          ))
      ) {
        bad = true;
        diagnostic(
          "template_widget_position_incompatible",
          `${channelPath}/widgetConfig`,
          "blocking",
        );
      }
      for (const [bIndex, binding] of spec.bindings.entries()) {
        if (binding.templateRef !== dep.ref || binding.surface !== surface) continue;
        const contract = manifest.dataContracts.find((d) => d.key === binding.contractKey);
        const provider = contract?.provider ?? "fiche_model";
        if (
          !contract ||
          ((binding.mode === "business_view" || binding.mode === "fiche_model") &&
            provider !== binding.mode)
        ) {
          bad = true;
          diagnostic(
            "template_binding_contract_incompatible",
            `/spec/bindings/${bIndex}`,
            "blocking",
          );
        }
        // Template contract version is distinct from view's parameter version.
        // Mapping, inputs, attachment policy and data exposure remain pending.
      }
      if (bad) incompatible = true;
      channels.push({
        surface,
        state: bad
          ? "incompatible"
          : params === "pending" || facts[0]?.compatibility !== "compatible"
            ? "pending"
            : "checked",
      });
    }
    if (manifest && row && !incompatible) {
      targets.set(dep.ref, { manifest, versionId: row.versionId });
      structuralTargets.set(dep.ref, row);
    }
    result.push({
      ...preflight,
      compatibility: incompatible ? "incompatible" : pending ? "unknown" : "compatible",
      installationAllowed: preflight.installationAllowed && !incompatible,
      channels,
    });
    observations.push({
      index: i,
      selected: [
        candidate.templateId,
        candidate.versionId,
        candidate.manifestSha256,
        candidate.catalogRevision,
        candidate.availability,
        candidate.healthStatus,
        candidate.compatibility,
      ],
      rowIdentity: row
        ? [row.ownerOrganizationId, row.assigned, row.entry, row.integrity, row.hostProtocol]
        : null,
      channels,
      manifest: manifest ? canonicalBundleJson(manifest) : null,
    });
  }
  for (const surface of surfaces) {
    const c = spec.project.channels[surface];
    if (c.templateRef === null && Object.keys(c.params).length)
      diagnostic(
        "parameters_without_template",
        `/spec/project/channels/${surface}/params`,
        "blocking",
      );
  }
  return { templates: result, observations, targets, structuralTargets };
}
