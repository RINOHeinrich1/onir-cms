import { type Actor, actorCan } from "@/application/actor";
import {
  PORTABLE_ASSET_LIMITS,
  portableAssetFormatIssue,
  portableAssetSizeValid,
} from "@/application/use-cases/chatbot-bundle/portable-asset-policy";
import { publicDiagnosticPathForSchema } from "@/application/use-cases/chatbot-bundle/preview-diagnostic-path";
import type { PortableAssetUse } from "@/application/use-cases/chatbot-bundle/validate-bundle";
import type {
  ProjectAssetPreview,
  ProjectSourcesPreview,
  ProjectSpec,
  ProjectTemplatePreview,
} from "@/domain/project-bundle/contracts";
import { PROJECT_BUNDLE_SCHEMA_V1 } from "@/domain/project-bundle/schema-v1";
import {
  CHATBOT_ZIP_LIMITS,
  TEMPLATE_ZIP_LIMITS,
} from "@/infrastructure/archive/chatbot-bundle-zip";
import type { AddDiagnostic } from "./preview-model-policy";

const publicPath = (path: string) =>
  publicDiagnosticPathForSchema(
    `/spec${path.replace(/^\/chatbot(?=\/|$)/, "/project")}`,
    PROJECT_BUNDLE_SCHEMA_V1,
  );

/** No asset reader. The parser supplied typed positions from native V1
 * traversal. Do not fetch a URL, resolve an archive path, digest or local ID.
 * Even a correct SHA declaration is not evidence of bytes. */
export function previewAssets(input: {
  spec: ProjectSpec;
  uses: readonly PortableAssetUse[];
  actor: Actor;
  templates: readonly ProjectTemplatePreview[];
  sources: ProjectSourcesPreview;
  customFileExtensions: string;
  diagnostic: AddDiagnostic;
}) {
  const { spec, uses, actor, templates, sources, diagnostic } = input;
  const assets: ProjectAssetPreview[] = [];
  let declaredNonPackageBytes = 0;
  let presentationBytes = 0,
    recordBytes = 0,
    presentationCount = 0,
    recordCount = 0;
  let packagesRequireReview = false;
  const byRef = new Map<string, string[]>();
  for (const use of uses) {
    const paths = byRef.get(use.ref) ?? [];
    paths.push(use.path);
    byRef.set(use.ref, paths);
  }
  // Existing bounded archive transport applies if the document is packed later.
  const transportExceeded =
    spec.dependencies.assets.filter((a) => a.kind === "template_package").length > 2 ||
    spec.dependencies.assets.reduce((n, a) => n + a.sizeBytes, 0) > CHATBOT_ZIP_LIMITS.expanded;
  for (const [i, asset] of spec.dependencies.assets.entries()) {
    const path = `/spec/dependencies/assets/${i}`;
    const paths = byRef.get(asset.ref) ?? [];
    const decide = (state: ProjectAssetPreview["state"], code: string) => {
      assets.push({
        ref: asset.ref,
        kind: asset.kind,
        state,
        uses: [...new Set(paths.map(publicPath))],
      });
      diagnostic(code, path, state === "blocked" ? "blocking" : "resolution_required");
    };
    if (paths.length === 0) {
      decide("unused_review", "asset_unused_removal_review_required");
      continue;
    }
    if (transportExceeded) {
      decide("blocked", "asset_transport_budget_exceeded");
      continue;
    }
    if (asset.kind === "template_package") {
      const targets = paths.map((p) => {
        const index = /^\/dependencies\/templates\/(\d+)\/packageAssetRef$/.exec(p)?.[1];
        const dep = index === undefined ? undefined : spec.dependencies.templates[Number(index)];
        return templates.find((t) => t.ref === dep?.ref);
      });
      if (
        asset.mime !== "application/zip" ||
        asset.customExtension !== undefined ||
        !Number.isSafeInteger(asset.sizeBytes) ||
        asset.sizeBytes <= 0 ||
        asset.sizeBytes > TEMPLATE_ZIP_LIMITS.compressed
      ) {
        decide("blocked", "template_package_declaration_invalid");
        continue;
      }
      if (
        targets.every(
          (t) =>
            t?.knowledge === "verified_manifest" &&
            t.compatibility !== "incompatible" &&
            (t.availability === "installed" ||
              (t.availability === "available" && t.installationAllowed)),
        )
      ) {
        // Exact catalog reuse can avoid transport, but never silently override
        // a caller's supplied package intention or treat the digest as evidence.
        decide("package_reuse_review", "template_package_reuse_review_required");
        continue;
      }
      packagesRequireReview = true;
      if (targets.length !== 1) {
        decide("blocked", "template_package_identity_ambiguous");
        continue;
      }
      if (!actorCan(actor, "visualtemplates:upload")) {
        decide("blocked", "template_upload_forbidden");
        continue;
      }
      decide("package_upload_review", "template_package_bytes_and_manifest_required");
      continue;
    }
    const presentation = asset.kind === "template_param";
    if (!actorCan(actor, presentation ? "links:update" : "links:import_data")) {
      decide("blocked", "asset_permission_denied");
      continue;
    }
    if (!portableAssetSizeValid(asset)) {
      decide("blocked", "asset_size_invalid");
      continue;
    }
    if (presentation) {
      presentationCount++;
      presentationBytes += asset.sizeBytes;
    } else {
      recordCount++;
      recordBytes += asset.sizeBytes;
    }
    if (
      presentationCount > PORTABLE_ASSET_LIMITS.perKind ||
      recordCount > PORTABLE_ASSET_LIMITS.perKind ||
      presentationBytes > PORTABLE_ASSET_LIMITS.presentationBytes ||
      recordBytes > PORTABLE_ASSET_LIMITS.recordBytes
    ) {
      decide("blocked", "asset_budget_exceeded");
      continue;
    }
    const formatIssue = portableAssetFormatIssue(asset, input.customFileExtensions);
    if (formatIssue) {
      decide("blocked", formatIssue);
      continue;
    }
    const invalidTarget = paths.some((p) => {
      if (presentation) {
        const surface = /^\/chatbot\/channels\/(page|widget)\/params\//.exec(p)?.[1];
        if (surface !== "page" && surface !== "widget") return true;
        const ref = spec.project.channels[surface].templateRef;
        return (
          ref === null ||
          templates
            .find((t) => t.ref === ref)
            ?.channels.some((c) => c.surface === surface && c.state === "incompatible") === true
        );
      }
      const index = /^\/records\/(\d+)\//.exec(p)?.[1];
      const record = index === undefined ? undefined : spec.records[Number(index)];
      return !record || sources.records.find((r) => r.ref === record.ref)?.state === "blocked";
    });
    if (invalidTarget) {
      decide("blocked", "asset_target_unavailable");
      continue;
    }
    // Logical bytes once per used ref, not content deduplication or physical
    // storage. No package bytes counted as installed/unpacked size.
    declaredNonPackageBytes += asset.sizeBytes;
    decide("bytes_required", "asset_bytes_required");
  }
  if (transportExceeded)
    diagnostic("asset_transport_budget_exceeded", "/spec/dependencies/assets", "blocking");
  return { assets, declaredNonPackageBytes, packagesRequireReview };
}
