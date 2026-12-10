import { type Actor, actorCan } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import {
  TEMPLATE_PARAM_IMAGE_MAX_BYTES,
  TEMPLATE_PARAM_IMAGE_MIME_TYPES,
} from "@/application/use-cases/template-params/manage-template-param-assets";
import { FICHE_RESOURCE_MAX_BYTES } from "@/domain/fiche-resource";
import { detectFileMime } from "@/domain/file-format-inspection";
import {
  customFileExtensionAllowed,
  customFileExtensionFromName,
  isFileMime,
  OPAQUE_FILE_MIME,
} from "@/domain/file-formats";
import {
  inspectRecords,
  type RecordInspection,
  type RecordInspectionReaders,
} from "./inspect-records";
import { type BundleIssue, collectPortableAssetUses } from "./validate-bundle";

type Asset = {
  ref: string;
  kind: "template_package" | "template_param" | "fiche_resource";
  fileName: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  customExtension?: string;
};
type Bundle = {
  dependencies: { assets: Asset[]; templates: { ref: string }[] };
  records?: { ref: string }[];
};
export type AssetInspectionReaders = RecordInspectionReaders & {
  sha256Bytes(data: Uint8Array): string;
  /** Trusted instance policy (ONIR_CUSTOM_FILE_EXTENSIONS), never bundle input. */
  customFileExtensions?: string;
};
type Decision = {
  ref: string;
  action: "validated" | "omit" | "blocked" | "choice_required";
  code: string;
  paths: string[];
};
export type AssetInspection =
  | { ok: false; issues: BundleIssue[] }
  | {
      ok: true;
      stage: "assets";
      readyToImport: false;
      records: Extract<RecordInspection, { ok: true }>;
      decisions: Decision[];
      verifiedAssets: { ref: string; kind: Asset["kind"]; sizeBytes: number; sha256: string }[];
      /** New bytes only, not a quota reservation or permission to persist. */
      verifiedBytes: number;
      channelsWithVerifiedAssets: ("page" | "widget")[];
    };

const MAX_PRESENTATION_BYTES = 32 * 1024 * 1024;
const MAX_RECORD_BYTES = 64 * 1024 * 1024;
const MAX_PER_KIND = 100;

export type AssetInputMode = "explicit" | "verified_archive";

/** Internal dry-run. supplied is an ephemeral, request-bound
 * collection of explicitly provided bytes; never resolve a key, URL, path or hash
 * from the client to storage. The trusted caller must bound transport before allocation.
 * B06 handles archive intake. B04 must revalidate real bytes and native references. */
export async function inspectAssets(
  readers: AssetInspectionReaders,
  actor: Actor,
  text: string,
  bindingOptions: unknown = {},
  dataOptions: unknown = {},
  supplied: ReadonlyMap<string, Uint8Array> = new Map(),
  inputMode: AssetInputMode = "explicit",
): Promise<AssetInspection> {
  const records = await inspectRecords(readers, actor, text, bindingOptions, dataOptions);
  if (!records.ok) return records;
  const parsed = readers.parse(text);
  if (!parsed.ok) return parsed;
  const bundle = parsed.bundle as Bundle;
  const { issues, uses } = collectPortableAssetUses(bundle);
  if (issues.length > 0) return { ok: false, issues };
  const functional = records.bindings.functional;
  const structural = functional.structural;
  const plannedRecords = new Set(records.records.map((r) => r.ref));
  const pendingChannels = new Set(
    functional.decisions.filter((d) => d.code === "channel_assets_unresolved").map((d) => d.ref),
  );
  const byRef = new Map<string, string[]>();
  for (const use of uses) {
    const paths = byRef.get(use.ref) ?? [];
    paths.push(use.path);
    byRef.set(use.ref, paths);
  }
  const required = new Map<string, string[]>();
  for (const asset of bundle.dependencies.assets) {
    const paths = (byRef.get(asset.ref) ?? []).filter((path) => {
      const recordIndex = /^\/records\/(\d+)\//.exec(path)?.[1];
      if (recordIndex !== undefined) {
        const record = bundle.records?.[Number(recordIndex)];
        return record !== undefined && plannedRecords.has(record.ref);
      }
      const surface = /^\/chatbot\/channels\/(page|widget)\/params\//.exec(path)?.[1];
      return surface !== undefined && pendingChannels.has(surface);
    });
    if (asset.kind !== "template_package" && paths.length > 0) required.set(asset.ref, paths);
  }
  // The explicit input contract stays strict. A complete archive has already
  // passed transport checks for every declared entry, including omitted ones.
  // Only the selected/required subset below can enter native inspection or quota.
  const declared = new Set(bundle.dependencies.assets.map((asset) => asset.ref));
  const invalidSupplied =
    inputMode === "verified_archive"
      ? supplied.size !== declared.size || [...supplied.keys()].some((ref) => !declared.has(ref))
      : [...supplied.keys()].some((ref) => !required.has(ref));
  if (supplied.size > MAX_PER_KIND * 2 || invalidSupplied)
    throw new ValidationError("Ressources fournies hors du périmètre de l'inspection");

  const result: Extract<AssetInspection, { ok: true }> = {
    ok: true,
    stage: "assets",
    readyToImport: false,
    records,
    decisions: [],
    verifiedAssets: [],
    verifiedBytes: 0,
    channelsWithVerifiedAssets: [],
  };
  let presentationBytes = 0;
  let recordBytes = 0;
  let presentationCount = 0;
  let recordCount = 0;
  for (const asset of bundle.dependencies.assets) {
    const paths = required.get(asset.ref);
    const decide = (action: Decision["action"], code: string) => {
      result.decisions.push({ ref: asset.ref, action, code, paths: paths ?? [] });
    };
    if (asset.kind === "template_package") {
      const templatePaths = byRef.get(asset.ref) ?? [];
      const templates = templatePaths.map((path) => {
        const index = /^\/dependencies\/templates\/(\d+)\/packageAssetRef$/.exec(path)?.[1];
        return index === undefined ? undefined : bundle.dependencies.templates[Number(index)]?.ref;
      });
      if (
        templates.length > 0 &&
        templates.every((ref) => structural.targets.templates.some((t) => t.ref === ref))
      )
        decide("omit", "package_transport_not_required");
      else if (
        inputMode === "verified_archive" &&
        templates.length === 1 &&
        structural.plannedTemplates?.some(
          (t) => t.ref === templates[0] && t.packageAssetRef === asset.ref,
        )
      ) {
        result.decisions.push({
          ref: asset.ref,
          action: "validated",
          code: "package_private_install_planned",
          paths: templatePaths,
        });
      } else if (templates.length > 0) decide("blocked", "package_installation_required");
      else decide("omit", "asset_not_used");
      continue;
    }
    if (paths === undefined) {
      decide("omit", "asset_not_used_in_resolved_plan");
      continue;
    }
    const presentation = asset.kind === "template_param";
    if (!actorCan(actor, presentation ? "links:update" : "links:import_data")) {
      decide("blocked", "asset_permission_denied");
      continue;
    }
    const maxBytes = presentation ? TEMPLATE_PARAM_IMAGE_MAX_BYTES : FICHE_RESOURCE_MAX_BYTES;
    if (
      !Number.isSafeInteger(asset.sizeBytes) ||
      asset.sizeBytes <= 0 ||
      asset.sizeBytes > maxBytes
    ) {
      decide("blocked", "asset_size_invalid");
      continue;
    }
    // Count declared required bytes once per ref, including missing files.
    if (presentation) {
      presentationCount += 1;
      presentationBytes += asset.sizeBytes;
    } else {
      recordCount += 1;
      recordBytes += asset.sizeBytes;
    }
    if (
      presentationCount > MAX_PER_KIND ||
      recordCount > MAX_PER_KIND ||
      presentationBytes > MAX_PRESENTATION_BYTES ||
      recordBytes > MAX_RECORD_BYTES
    ) {
      decide("blocked", "asset_budget_exceeded");
      continue;
    }
    if (asset.customExtension !== undefined) {
      if (
        presentation ||
        asset.mime !== OPAQUE_FILE_MIME ||
        customFileExtensionFromName(asset.fileName) !== asset.customExtension ||
        !customFileExtensionAllowed(asset.customExtension, readers.customFileExtensions ?? "")
      ) {
        decide("blocked", "asset_custom_format_forbidden");
        continue;
      }
    } else if (
      presentation
        ? !TEMPLATE_PARAM_IMAGE_MIME_TYPES.some((mime) => mime === asset.mime)
        : !isFileMime(asset.mime)
    ) {
      decide("blocked", "asset_mime_invalid");
      continue;
    }
    const bytes = supplied.get(asset.ref);
    if (bytes === undefined) {
      decide("choice_required", "asset_bytes_required");
      continue;
    }
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== asset.sizeBytes) {
      decide("blocked", "asset_size_mismatch");
      continue;
    }
    // Snapshot this buffer before validation; no references to it escape.
    const data = Uint8Array.from(bytes);
    if (readers.sha256Bytes(data) !== asset.sha256) {
      decide("blocked", "asset_digest_mismatch");
      continue;
    }
    if (asset.customExtension === undefined && detectFileMime(data) !== asset.mime) {
      decide("blocked", "asset_mime_mismatch");
      continue;
    }
    result.verifiedAssets.push({
      ref: asset.ref,
      kind: asset.kind,
      sizeBytes: asset.sizeBytes,
      sha256: asset.sha256,
    });
    result.verifiedBytes += asset.sizeBytes;
    decide("validated", "asset_bytes_verified");
  }
  const verified = new Set(result.verifiedAssets.map((a) => a.ref));
  for (const surface of ["page", "widget"] as const) {
    const refs = uses.filter((use) => use.path.startsWith(`/chatbot/channels/${surface}/params/`));
    if (
      pendingChannels.has(surface) &&
      refs.length > 0 &&
      refs.every((use) => verified.has(use.ref))
    )
      result.channelsWithVerifiedAssets.push(surface);
  }
  return result;
}
