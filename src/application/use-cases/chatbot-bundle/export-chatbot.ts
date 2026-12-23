import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { ChatLink } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import { exportLinkDependencies, type LinkDependencyReaders } from "./export-link-dependencies";
import { rejectKnownLocalResource } from "./export-presentation-assets";
import type { RecordAssetReader } from "./export-record-assets";
import type { RecordExportReader } from "./export-record-data";
import { exportTemplateBindings } from "./export-template-bindings";
import { BUNDLE_LIMITS, type BundleValidation } from "./validate-bundle";

type BindingReaders = Parameters<typeof exportTemplateBindings>[0];
export type ChatbotExportReaders = LinkDependencyReaders &
  Pick<BindingReaders, "fiches" | "models" | "businessViews"> & {
    records?: RecordExportReader;
    recordAssets?: RecordAssetReader;
  };

const FLAG_DEFAULTS = {
  includeRecords: false,
  includeAssets: false,
  includeRecordAssets: false,
  includeTemplatePackages: false,
  includeAiPreference: false,
  includeWebhooks: true,
} as const;
type Flags = { -readonly [K in keyof typeof FLAG_DEFAULTS]: boolean };
type Selection = { modelRef: string; recordId: string };
type Transport = "json" | "archive";
export type ChatbotExportOptions = Flags & { selections: Selection[]; transport: Transport };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const MAX_ASSETS = 100;
const MAX_ASSET_BYTES = 64 * 1024 * 1024;
function invalid(): never {
  throw new ValidationError("Options d'export invalides ou non prises en charge");
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Strict request DTO. Acknowledgement is not permission and does not certify
 * that a prompt or free text has been anonymized. Do not log this DTO. */
export function parseExportOptions(input: unknown): ChatbotExportOptions {
  if (
    !object(input) ||
    !Object.hasOwn(input, "acknowledgeSensitiveContent") ||
    input.acknowledgeSensitiveContent !== true
  )
    invalid();
  const flags: Flags = { ...FLAG_DEFAULTS };
  let transport: Transport = "json";
  for (const [key, value] of Object.entries(input)) {
    if (key === "acknowledgeSensitiveContent" || key === "selections") continue;
    if (key === "transport") {
      if (value !== "json" && value !== "archive") invalid();
      transport = value;
      continue;
    }
    if (!Object.hasOwn(FLAG_DEFAULTS, key) || typeof value !== "boolean") invalid();
    flags[key as keyof Flags] = value;
  }
  if (
    (flags.includeTemplatePackages && transport !== "archive") ||
    (flags.includeRecordAssets && !flags.includeRecords)
  )
    invalid();
  const raw = Object.hasOwn(input, "selections") ? input.selections : [];
  if (!Array.isArray(raw) || raw.length > 500 || (!flags.includeRecords && raw.length !== 0))
    invalid();
  const selections: Selection[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (
      !object(entry) ||
      Object.keys(entry).length !== 2 ||
      !Object.hasOwn(entry, "modelRef") ||
      !Object.hasOwn(entry, "recordId") ||
      typeof entry.modelRef !== "string" ||
      !REF.test(entry.modelRef) ||
      typeof entry.recordId !== "string" ||
      !UUID.test(entry.recordId)
    )
      invalid();
    const recordId = entry.recordId.toLowerCase();
    if (ids.has(recordId)) invalid();
    ids.add(recordId);
    selections.push({ modelRef: entry.modelRef, recordId });
  }
  return { ...flags, selections, transport };
}

/** Check before any business read, and again using the fresh actor before
 * delivery. Native per-dependency checks in the projections are cumulative. */
export function assertChatbotExportAccess(actor: Actor, options: ChatbotExportOptions): string {
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "fiches_collecte:read");
  assertCan(actor, "project:read");
  const org = organizationOf(actor);
  if (options.includeRecords) assertCan(actor, "links:export_data");
  if (options.includeWebhooks) {
    assertCan(actor, "webhooks:read");
    assertCan(actor, "webhooks:update");
  }
  if (options.includeAiPreference) assertCan(actor, "ai:read");
  if (options.includeAssets) assertCan(actor, "links:update");
  if (options.includeTemplatePackages) assertCan(actor, "visualtemplates:read");
  return org;
}

/** Limited known-marker check, not a general DLP system. Validate before this
 * walk so B01 has already bounded depth and size. No sensitive value in errors. */
function checkKnownPrivateValues(value: unknown): void {
  if (typeof value === "string") {
    rejectKnownLocalResource(value);
    if (
      /orgs\/[0-9a-f-]+\/|onir-resource(?:-v2)?:|[?&](?:x-amz-credential|x-amz-security-token|x-goog-credential)=/i.test(
        value,
      ) ||
      /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(value)
    )
      throw new ValidationError("Contenu interne ou potentiellement sensible dans le bundle");
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      checkKnownPrivateValues(key);
      checkKnownPrivateValues(child);
    }
  }
}

/** Compose exactly one document from trusted link/config and readers belonging
 * to the SAME database read snapshot. No HTTP exposure in D1. D2 must bind
 * uncached repositories to one transaction, reauthorize and audit delivery. */
export async function exportChatbot(
  readers: ChatbotExportReaders,
  actor: Actor,
  link: ChatLink,
  config: ChatbotConfig,
  input: unknown,
  validate: (text: string) => BundleValidation,
) {
  const options = parseExportOptions(input);
  const org = assertChatbotExportAccess(actor, options);
  if (link.organizationId !== org || config.organizationId !== org || config.chatLinkId !== link.id)
    throw new ValidationError("Chatbot absent ou non autorisé");
  if (options.includeRecords && readers.records === undefined) invalid();
  if (options.includeRecordAssets && readers.recordAssets === undefined) invalid();
  const projection = await exportLinkDependencies(readers, actor, link, options);
  // Presentation files are read first. Share the remaining global budget with
  // the fiche reader so a mixed bundle cannot consume both independent limits.
  let remainingBytes =
    MAX_ASSET_BYTES - projection.assets.reduce((n, asset) => n + asset.sizeBytes, 0);
  let remainingCount = MAX_ASSETS - projection.assets.length;
  const recordReader = readers.recordAssets;
  const boundedAssets: RecordAssetReader | undefined =
    options.includeRecordAssets && recordReader !== undefined
      ? {
          async readVerified(organizationId, key, maxBytes) {
            if (organizationId !== org || remainingCount <= 0 || remainingBytes <= 0) return null;
            const budget = Math.min(remainingBytes, maxBytes);
            const row = await recordReader.readVerified(organizationId, key, budget);
            if (
              row === null ||
              !Number.isSafeInteger(row.sizeBytes) ||
              row.sizeBytes <= 0 ||
              row.sizeBytes > budget
            )
              return null;
            remainingCount--;
            remainingBytes -= row.sizeBytes;
            return row;
          },
        }
      : undefined;
  const composed = await exportTemplateBindings(
    readers,
    actor,
    link,
    config,
    projection,
    options.includeRecords && readers.records !== undefined
      ? {
          reader: readers.records,
          options,
          ...(boundedAssets === undefined ? {} : { assets: boundedAssets }),
        }
      : undefined,
  );
  const { graph, records, bindings } = composed;
  const assets = [...projection.assets, ...composed.assets];
  if (
    assets.length > MAX_ASSETS ||
    new Set(assets.map((asset) => asset.ref)).size !== assets.length ||
    assets.reduce((total, asset) => total + asset.sizeBytes, 0) > MAX_ASSET_BYTES
  )
    throw new ValidationError("Limites cumulées des assets du bundle dépassées");
  const warnings = [...projection.warnings, ...graph.warnings];
  const omissions = [...projection.omissions];
  if (!options.includeRecords)
    omissions.push({
      code: "records_not_requested",
      path: "/records",
      message: "Données métier non demandées ; aucune lecture de fiche effectuée.",
    });
  if (link.type === "specifique")
    warnings.push({
      code: "app_user_binding_required",
      path: "/chatbot/appUserBinding",
      message: "Association à l’utilisateur à résoudre dans l'organisation cible.",
    });
  if (projection.templates.length > 0 && !options.includeTemplatePackages)
    warnings.push({
      code: "template_packages_not_included",
      path: "/dependencies/templates",
      message: "Versions exactes des templates à installer dans l'organisation cible si absentes.",
    });
  // Conservative: complete never implies standalone or automatic importability.
  // A warning, omitted component or unresolved dependency is reported as partial.
  const { selections: _selections, transport: _transport, ...reportOptions } = options;
  const bundle = {
    format: "onir.chatbot-bundle",
    formatVersion: 1,
    metadata: { name: link.label },
    chatbot: { ...projection.chatbot, config: graph.config },
    dependencies: {
      templates: projection.templates,
      models: graph.models,
      modelVersions: graph.modelVersions,
      privacyPolicies: projection.privacyPolicies,
      assets,
      recordReferences: graph.recordReferences,
      secrets: projection.secrets,
    },
    records,
    bindings,
    webhooks: projection.webhooks,
    exportReport: {
      complete:
        warnings.length === 0 &&
        omissions.length === 0 &&
        assets.length === 0 &&
        graph.recordReferences.length === 0 &&
        projection.secrets.length === 0,
      warnings,
      omissions,
      options: reportOptions,
    },
  };
  const text = JSON.stringify(bundle);
  if (new TextEncoder().encode(text).length > BUNDLE_LIMITS.bytes)
    throw new ValidationError("Bundle trop volumineux");
  // Never expose parser errors containing a user's values. Validate the exact
  // serialized bytes, and return those same bytes rather than another projection.
  if (!validate(text).ok)
    throw new ValidationError("Bundle exporté incompatible avec le contrat V1");
  checkKnownPrivateValues(bundle);
  return { text, recordCount: records.length, assetCount: assets.length };
}
