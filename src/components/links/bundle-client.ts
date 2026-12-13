import type {
  ImportPreview,
  PreviewInput,
} from "@/application/use-cases/chatbot-bundle/preview-import";

export type BundlePreview = ImportPreview & {
  confirmation?: { expiresAt: string; proof: string };
};
export type CommitRequest = PreviewInput & {
  planHash: string;
  confirmation: NonNullable<BundlePreview["confirmation"]>;
  idempotencyKey: string;
  secretValues: { ref: string; value: string }[];
};
export type BundleCommitResult = {
  linkId: string;
  counts: {
    modelsCreated: number;
    modelsReused: number;
    versionsCreated: number;
    recordsCreated: number;
    recordsReused: number;
    webhooksCreated: number;
    webhooksOmitted: number;
  };
  warnings: string[];
  replayed: boolean;
};

export const MAX_BUNDLE_BYTES = 5 * 1024 * 1024;
export function newPreviewInput(bundle = ""): PreviewInput {
  return { bundle, bindingOptions: {}, dataOptions: { includeRecords: false }, webhookOptions: {} };
}
export function canConfirm(preview: BundlePreview | null, now: number): boolean {
  return Boolean(
    preview?.ok &&
      (preview.status === "ready" || preview.status === "secrets_required") &&
      preview.confirmation &&
      Date.parse(preview.confirmation.expiresAt) > now,
  );
}
export function commitRequest(
  input: PreviewInput,
  preview: BundlePreview,
  values: ReadonlyMap<string, string>,
  key: string,
  now: number,
): CommitRequest {
  if (!preview.ok || !preview.confirmation || !canConfirm(preview, now))
    throw new Error("Prévisualisation à renouveler");
  const encoder = new TextEncoder();
  let total = 0;
  const secretValues = preview.secretSlots.map(({ ref }) => {
    const value = values.get(ref);
    if (!value) throw new Error("Tous les slots requis doivent être renseignés");
    const bytes = encoder.encode(value).length;
    total += bytes;
    if (bytes > 100_000 || total > 2 * 1024 * 1024)
      throw new Error("Valeurs de slots trop volumineuses");
    return { ref, value };
  });
  return {
    ...input,
    planHash: preview.planHash,
    confirmation: preview.confirmation,
    idempotencyKey: key,
    secretValues,
  };
}
export function withRef(
  options: Record<string, unknown>,
  key: string,
  ref: string,
  other?: string,
): Record<string, unknown> {
  const current = Array.isArray(options[key]) ? (options[key] as string[]) : [];
  const next: Record<string, unknown> = { ...options, [key]: [...new Set([...current, ref])] };
  if (other && Array.isArray(options[other]))
    next[other] = (options[other] as string[]).filter((item) => item !== ref);
  return next;
}

export type ArchiveMode = "json" | "archive";
export type ArchiveCommitMetadata = Omit<CommitRequest, "bundle"> & { bundle?: never };
const ARCHIVE_HEADERS = {
  "Content-Type": "application/octet-stream",
  "X-Onir-Bundle-Archive": "1",
};
export function buildArchiveRequest(
  metadata: Record<string, unknown>,
  zip: Uint8Array,
): Uint8Array {
  const encoded = new TextEncoder().encode(JSON.stringify(metadata));
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, encoded.length, false);
  const body = new Uint8Array(4 + encoded.length + zip.length);
  body.set(header, 0);
  body.set(encoded, 4);
  body.set(zip, 4 + encoded.length);
  return body;
}
export function archiveHeaders(): Record<string, string> {
  return { ...ARCHIVE_HEADERS };
}
export function archiveCommitMetadata(
  input: PreviewInput,
  preview: BundlePreview,
  values: ReadonlyMap<string, string>,
  key: string,
  now: number,
): Record<string, unknown> {
  const request = commitRequest(input, preview, values, key, now);
  const { bundle: _bundle, ...metadata } = request;
  return metadata;
}
