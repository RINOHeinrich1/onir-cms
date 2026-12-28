import { createHash } from "node:crypto";
import { type Actor, actorCan, assertCan, organizationOf } from "@/application/actor";
import type {
  FicheCollecteRepository,
  FicheCollecteVersion,
} from "@/application/ports/fiche-collecte-repository";
import type { ProjectAccessPreviewReader } from "@/application/ports/project-access-preview-reader";
import type {
  BindingDefaultFact,
  ProjectBindingPreviewReader,
} from "@/application/ports/project-binding-preview-reader";
import type { ProjectOperationalPreviewReader } from "@/application/ports/project-operational-preview-reader";
import type { ProjectTemplateCatalogReader } from "@/application/ports/project-template-catalog-repository";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { Confidentialite } from "@/domain/entities/confidentialite";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type {
  ProjectDiagnostic,
  ProjectResolutionDiagnostic,
  ProjectResolutionPreview,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";
import type { ImportedCatalogVersion } from "@/domain/project-template-catalog";
import type { ProjectContractValidation } from "@/infrastructure/project-bundle/parse-project-bundle";
import { previewAccess } from "./preview-access";
import { previewBindings } from "./preview-bindings";
import { previewModels } from "./preview-models";
import { previewOperational } from "./preview-operational";
import { previewPrivacy } from "./preview-privacy";
import { previewSources } from "./preview-sources";
import { previewTemplates } from "./preview-templates";
import { previewViews } from "./preview-views";

export type ProjectPreviewReaders = {
  catalogue: ProjectTemplateCatalogReader;
  bindings?: ProjectBindingPreviewReader;
  operational?: ProjectOperationalPreviewReader;
  access: ProjectAccessPreviewReader;
  models: Pick<FicheCollecteRepository, "findByKey" | "listVersions">;
};
export type ProjectPreviewDependencies = {
  parse: (text: string) => ProjectContractValidation;
  snapshot: <T>(org: string, read: (readers: ProjectPreviewReaders) => Promise<T>) => Promise<T>;
  ownershipEnabled: boolean;
  customFileExtensions?: string;
  chatViewsEnabled?: boolean;
  searchPilotEnabled?: (organizationId: string) => boolean;
};
/** Private identities captured by the same RLS snapshot as the C2 facts.
 * Never serialize these maps or accept them from an HTTP request. */
export type ProjectStructuralFacts = {
  templates: ReadonlyMap<string, ImportedCatalogVersion>;
  models: ReadonlyMap<string, FicheCollecte>;
  versions: ReadonlyMap<string, FicheCollecteVersion>;
  privacy: ReadonlyMap<string, Confidentialite>;
  bindingDefaults: readonly BindingDefaultFact[] | null;
};
export type ProjectPreviewResult =
  | { ok: false; issues: readonly ProjectDiagnostic[] }
  | { ok: true; preview: ProjectResolutionPreview };

/** Public C1/C2 result: never return the parsed portable document. */
export async function previewProjectResolution(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
): Promise<ProjectPreviewResult> {
  const inspected = await inspectProjectResolutionForPlanner(deps, actor, text);
  return inspected.ok ? { ok: true, preview: inspected.preview } : inspected;
}

/** Internal read-only projection of the SAME snapshot + parsed Spec. Never
 * serialize this result directly: the Spec may contain unapproved literals.
 * The caller cannot inject either a parsed Spec or a preview. */
export async function inspectProjectResolutionForPlanner(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
): Promise<
  | { ok: false; issues: readonly ProjectDiagnostic[] }
  | {
      ok: true;
      preview: ProjectResolutionPreview;
      spec: ProjectSpec;
      structuralFacts: ProjectStructuralFacts;
    }
> {
  assertCan(actor, "links:create");
  assertCan(actor, "project:read");
  assertCan(actor, "project:write");
  const organizationId = organizationOf(actor);
  const parsed = deps.parse(text);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  const { spec } = parsed.bundle;
  const d = spec.dependencies;
  // Retain bounded native structural inspection limits.
  if (
    spec.bindings.length > 40 ||
    spec.businessViews.length > 100 ||
    spec.attachments.length > 200 ||
    d.templates.length > 20 ||
    d.models.length > 20 ||
    d.modelVersions.length > 100 ||
    d.privacyPolicies.length > 20 ||
    spec.records.length > 500 ||
    d.recordReferences.length > 2000 ||
    d.sourceResources.length > 2000 ||
    spec.webhooks.length > 20 ||
    d.secrets.length > 2000
  )
    return {
      ok: false,
      issues: [{ code: "resolution_dependency_limit", path: "/spec/dependencies" }],
    };
  if (d.templates.length) assertCan(actor, "visualtemplates:list");
  if (d.models.length) assertCan(actor, "fiches_collecte:read");
  if (d.privacyPolicies.length) assertCan(actor, "confidentialites:read");
  return deps.snapshot(organizationId, async (readers) => {
    const diagnostics: ProjectResolutionDiagnostic[] = parsed.diagnostics.filter(
      (item) =>
        item.code !== "authorization_and_resolution_required" &&
        item.code !== "template_catalog_resolution_required",
    );
    const diagnostic = (
      code: string,
      path: string,
      kind: ProjectResolutionDiagnostic["kind"] = "resolution_required",
    ) => {
      if (!diagnostics.some((d) => d.code === code && d.path === path && d.kind === kind))
        diagnostics.push({ code, path, kind });
    };
    // Both inventories and all version reads are one snapshot in production.
    const imported = d.templates.length
      ? await readers.catalogue.listVisibleVersions(organizationId)
      : [];
    const known = d.templates.length ? await readers.catalogue.listKnownRevisions() : [];
    const templates = previewTemplates({
      spec,
      organizationId,
      canInstall: actorCan(actor, "visualtemplates:install"),
      imported,
      known,
      diagnostic,
    });
    const models = await previewModels({
      spec,
      actor,
      organizationId,
      ownershipEnabled: deps.ownershipEnabled,
      models: readers.models,
      diagnostic,
    });

    const access = await previewAccess({
      spec,
      organizationId,
      models: models.models,
      localTargets: models.localTargets,
      reader: readers.access,
      diagnostic,
    });
    const privacy = await previewPrivacy({
      spec,
      actor,
      organizationId,
      reader: readers.access.privacy,
      diagnostic,
    });

    const sources = previewSources({
      spec,
      actor,
      models: models.models,
      retrievals: models.retrievals,
      searchPilotEnabled: deps.searchPilotEnabled?.(organizationId) === true,
      diagnostic,
    });

    const graph = previewViews({
      spec,
      models: models.models,
      organizationId,
      chatViewsEnabled: deps.chatViewsEnabled === true,
      diagnostic,
    });
    const bindings = await previewBindings({
      spec,
      actor,
      organizationId,
      models: models.models,
      graph,
      templates: templates.templates,
      targets: templates.targets,
      ...(readers.bindings ? { reader: readers.bindings } : {}),
      diagnostic,
    });
    const operational = await previewOperational({
      spec,
      assetUses: parsed.assetUses,
      actor,
      organizationId,
      models: models.models,
      templates: templates.templates,
      sources,
      customFileExtensions: deps.customFileExtensions ?? "",
      ...(readers.operational ? { reader: readers.operational } : {}),
      diagnostic,
    });
    // Complete accounting of unresolved areas: this preview is deliberately
    // not a native functional validation, commit receipt, or provisioning plan.
    if (d.assets.length)
      diagnostic("asset_bytes_verification_required", "/spec/dependencies/assets");
    if (d.secrets.length)
      diagnostic("secret_slots_resolution_required", "/spec/dependencies/secrets");
    if (spec.records.length) diagnostic("record_native_materialization_required", "/spec/records");
    // Final native recompilation/publication on real targets is still pending.
    if (spec.bindings.length)
      diagnostic("binding_native_publication_validation_required", "/spec/bindings");
    if (spec.businessViews.length)
      diagnostic("view_native_compilation_required", "/spec/businessViews");
    if (spec.attachments.length)
      diagnostic("attachment_native_policy_validation_required", "/spec/attachments");
    if (spec.webhooks.length) diagnostic("webhook_native_validation_required", "/spec/webhooks");
    // B1 already calls the native persistence parser on a portable projection.
    // Actual model/source IDs and the full materialized config remain unverified.
    diagnostic("project_configuration_materialization_required", "/spec/project/config");
    diagnostic("ai_routing_resolution_required", "/spec/project/ai");
    diagnostic("provisioning_not_implemented", "/spec");

    const facts: Omit<ProjectResolutionPreview, "previewHash"> = {
      resolutionVersion: 1,
      stage: "dependency_preview",
      readyToProvision: false,
      status: diagnostics.some((d) => d.kind === "blocking") ? "blocked" : "choices_required",
      specHash: parsed.specHash,
      revision: 1,
      organizationId,
      actorId: actor.id,
      diagnostics,
      templates: templates.templates,
      models: models.models,
      access: { ...access.access, privacy: privacy.privacy },
      sources,
      viewGraph: { ...graph, bindings: bindings.bindings },
      operational: operational.operational,
    };
    // A deterministic observation fingerprint, not a MAC or a ready-plan hash.
    // Future commit must re-read authoritative facts and issue its own receipt.
    const previewHash = `sha256:${createHash("sha256")
      .update(
        canonicalBundleJson({
          facts,
          templateObservations: templates.observations,
          modelObservations: models.observations,
          accessObservations: access.observations,
          privacyObservations: privacy.observations,
          bindingObservations: bindings.observations,
          operationalObservations: operational.observations,
        }),
      )
      .digest("hex")}`;
    return {
      ok: true,
      preview: { ...facts, previewHash },
      spec,
      structuralFacts: {
        templates: templates.structuralTargets,
        models: models.localTargets,
        versions: models.versionTargets,
        privacy: privacy.targets,
        bindingDefaults: bindings.defaults,
      },
    };
  });
}
