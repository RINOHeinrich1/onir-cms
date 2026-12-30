import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { NotFoundError, ValidationError } from "@/application/errors";

export type ProjectBundleExportOptions = Readonly<{
  acknowledgeSensitiveContent: true;
  includeRecords?: false;
}>;

export type ProjectBundleExportResult = Readonly<{
  text: string;
  format: "onir.project-bundle";
  formatVersion: 1;
  diagnostics: readonly { code: string; path: string; message: string }[];
}>;

export function parseProjectBundleExportOptions(input: unknown): ProjectBundleExportOptions {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input as Record<string, unknown>).some(
      (key) => !["acknowledgeSensitiveContent", "includeRecords"].includes(key),
    ) ||
    (input as { acknowledgeSensitiveContent?: unknown }).acknowledgeSensitiveContent !== true ||
    (input as { includeRecords?: unknown }).includeRecords === true
  )
    throw new ValidationError("Options d'export projet invalides");
  return { acknowledgeSensitiveContent: true, includeRecords: false };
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
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  assertCan(actor, "project:read");
  assertCan(actor, "fiches_collecte:read");
  const options = parseProjectBundleExportOptions(rawOptions);
  if (!/^[a-f0-9-]{36}$/i.test(linkId)) throw new NotFoundError("Projet introuvable");
  const result = await read(actor, linkId.toLowerCase(), options);
  if (organizationOf(actor) === "") throw new ValidationError("Organisation requise");
  return result;
}
