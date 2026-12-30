import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";

const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export type ProjectBundleExportSelection = Readonly<{ modelRef: string; recordId: string }>;

export type ProjectBundleExportOptions = Readonly<{
  acknowledgeSensitiveContent: true;
  includeRecords?: boolean;
  includeAssets?: boolean;
  includeRecordAssets?: boolean;
  includeTemplatePackages?: boolean;
  includeAiPreference?: boolean;
  includeWebhooks?: boolean;
  transport?: "json" | "archive";
  selections?: readonly ProjectBundleExportSelection[];
}>;

export type ProjectBundleExportResult = Readonly<{
  text: string;
  format: "onir.project-bundle";
  formatVersion: 1;
  diagnostics: readonly { code: string; path: string; message: string }[];
  archive?: Uint8Array;
  archiveDigest?: string;
  recordCount?: number;
  assetCount?: number;
}>;

function invalid(): never {
  throw new ValidationError("Options d'export projet invalides");
}

/** Strict request DTO. Acknowledgement is not permission and does not certify
 * that free text has been anonymized. Defaults export structure only (no
 * business records, bytes or packages). */
export function parseProjectBundleExportOptions(input: unknown): ProjectBundleExportOptions {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (input as { acknowledgeSensitiveContent?: unknown }).acknowledgeSensitiveContent !== true
  )
    invalid();
  const raw = input as Record<string, unknown>;
  let includeRecords = false;
  let includeAssets = false;
  let includeRecordAssets = false;
  let includeTemplatePackages = false;
  let includeAiPreference = true;
  let includeWebhooks = true;
  let transport: "json" | "archive" = "json";
  for (const [key, value] of Object.entries(raw)) {
    if (key === "acknowledgeSensitiveContent" || key === "selections") continue;
    if (key === "transport") {
      if (value !== "json" && value !== "archive") invalid();
      transport = value;
      continue;
    }
    if (key === "includeRecords") {
      if (typeof value !== "boolean") invalid();
      includeRecords = value;
      continue;
    }
    if (key === "includeAssets") {
      if (typeof value !== "boolean") invalid();
      includeAssets = value;
      continue;
    }
    if (key === "includeRecordAssets") {
      if (typeof value !== "boolean") invalid();
      includeRecordAssets = value;
      continue;
    }
    if (key === "includeTemplatePackages") {
      if (typeof value !== "boolean") invalid();
      includeTemplatePackages = value;
      continue;
    }
    if (key === "includeAiPreference") {
      if (typeof value !== "boolean") invalid();
      includeAiPreference = value;
      continue;
    }
    if (key === "includeWebhooks") {
      if (typeof value !== "boolean") invalid();
      includeWebhooks = value;
      continue;
    }
    invalid();
  }
  if (
    (includeTemplatePackages && transport !== "archive") ||
    (includeRecordAssets && !includeRecords)
  )
    invalid();
  const rawSelections = Object.hasOwn(raw, "selections") ? raw.selections : [];
  if (
    !Array.isArray(rawSelections) ||
    rawSelections.length > 500 ||
    (!includeRecords && rawSelections.length !== 0)
  )
    invalid();
  const selections: ProjectBundleExportSelection[] = [];
  const ids = new Set<string>();
  for (const entry of rawSelections) {
    if (
      entry === null ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      Object.keys(entry).length !== 2 ||
      typeof (entry as { modelRef?: unknown }).modelRef !== "string" ||
      !REF.test((entry as { modelRef: string }).modelRef) ||
      typeof (entry as { recordId?: unknown }).recordId !== "string" ||
      !UUID.test((entry as { recordId: string }).recordId)
    )
      invalid();
    const modelRef = (entry as { modelRef: string }).modelRef;
    const recordId = (entry as { recordId: string }).recordId.toLowerCase();
    if (ids.has(recordId)) invalid();
    ids.add(recordId);
    selections.push({ modelRef, recordId });
  }
  return {
    acknowledgeSensitiveContent: true,
    includeRecords,
    includeAssets,
    includeRecordAssets,
    includeTemplatePackages,
    includeAiPreference,
    includeWebhooks,
    transport,
    selections,
  };
}

function assertExportAccess(actor: Actor, options: ProjectBundleExportOptions): void {
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "project:read");
  assertCan(actor, "fiches_collecte:read");
  if (options.includeRecords === true) assertCan(actor, "links:export_data");
  if (options.includeWebhooks !== false) {
    assertCan(actor, "webhooks:read");
    assertCan(actor, "webhooks:update");
  }
  if (options.includeAiPreference !== false) assertCan(actor, "ai:read");
  if (options.includeAssets === true) assertCan(actor, "links:update");
  if (options.includeTemplatePackages === true) assertCan(actor, "visualtemplates:read");
}

export type ProjectBundleExportReader = (
  actor: Actor,
  linkId: string,
  options: ProjectBundleExportOptions,
) => Promise<ProjectBundleExportResult>;

export async function exportProjectBundle(
  read: ProjectBundleExportReader,
  actor: Actor,
  linkId: string,
  rawOptions: unknown,
): Promise<ProjectBundleExportResult> {
  const options = parseProjectBundleExportOptions(rawOptions);
  assertExportAccess(actor, options);
  if (!/^[a-f0-9-]{36}$/i.test(linkId)) throw new NotFoundError("Projet introuvable");
  const result = await read(actor, linkId.toLowerCase(), options);
  if (organizationOf(actor) === "") throw new ValidationError("Organisation requise");
  return result;
}
