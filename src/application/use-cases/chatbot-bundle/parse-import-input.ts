import { ValidationError } from "@/application/errors";
import { type PreviewInput, parsePreviewInput } from "./preview-import";
import { assertExactSecretSlots, parseSecretSlotValues } from "./secret-slots";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;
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
    !DIGEST.test(confirmation.proof)
  )
    return invalid();
  const slots = parseSecretSlotValues(secretValues);
  if (slots === null) return invalid();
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
  assertExactSecretSlots(required, values, "Slots d'importation incomplets ou inattendus");
}
