import { ValidationError } from "@/application/errors";
import { type PreviewInput, parsePreviewInput } from "./preview-import";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const MAX_SLOT_BYTES = 100_000;
const MAX_TOTAL_SLOT_BYTES = 2 * 1024 * 1024;
const MAX_SLOTS = 512;

type Obj = Record<string, unknown>;
function object(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export type CommitImportInput = {
  preview: PreviewInput;
  planHash: string;
  confirmation: { expiresAt: string; proof: string };
  idempotencyKey: string;
  secretValues: ReadonlyMap<string, string>;
};

/** Parses the protected commit envelope only. No client authority or plan.
 * The caller must bound HTTP bytes before parsing and never log this object. */
export function parseCommitImportInput(raw: unknown): CommitImportInput {
  const invalid = (): never => {
    throw new ValidationError("Enveloppe d'importation invalide");
  };
  if (!object(raw)) return invalid();
  const { planHash, confirmation, idempotencyKey, secretValues, ...preview } = raw;
  if (
    typeof planHash !== "string" ||
    !DIGEST.test(planHash) ||
    typeof idempotencyKey !== "string" ||
    !UUID.test(idempotencyKey) ||
    !object(confirmation) ||
    Object.keys(confirmation).length !== 2 ||
    typeof confirmation.expiresAt !== "string" ||
    confirmation.expiresAt.length > 32 ||
    typeof confirmation.proof !== "string" ||
    !DIGEST.test(confirmation.proof) ||
    !Array.isArray(secretValues) ||
    secretValues.length > MAX_SLOTS
  )
    return invalid();
  const slots = new Map<string, string>();
  const encoder = new TextEncoder();
  let total = 0;
  for (const item of secretValues) {
    if (
      !object(item) ||
      Object.keys(item).length !== 2 ||
      typeof item.ref !== "string" ||
      !REF.test(item.ref) ||
      slots.has(item.ref) ||
      typeof item.value !== "string" ||
      item.value.trim() === ""
    )
      return invalid();
    const bytes = encoder.encode(item.value).byteLength;
    total += bytes;
    if (bytes > MAX_SLOT_BYTES || total > MAX_TOTAL_SLOT_BYTES) return invalid();
    slots.set(item.ref, item.value);
  }
  return {
    preview: parsePreviewInput(preview),
    planHash,
    confirmation: { expiresAt: confirmation.expiresAt, proof: confirmation.proof },
    idempotencyKey,
    secretValues: slots,
  };
}

/** Only refs actually required by the freshly recomposed server-side plan
 * are accepted. Omitted endpoints must not contribute required slots. */
export function assertExactImportSlots(
  required: readonly { ref: string }[],
  values: ReadonlyMap<string, string>,
): void {
  const refs = new Set(required.map(({ ref }) => ref));
  if (refs.size !== values.size || [...refs].some((ref) => !values.has(ref)))
    throw new ValidationError("Slots d'importation incomplets ou inattendus");
}
