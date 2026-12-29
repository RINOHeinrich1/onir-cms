import { ValidationError } from "@/application/errors";

export const MAX_SECRET_SLOTS = 512;
export const MAX_SECRET_SLOT_BYTES = 100_000;
export const MAX_TOTAL_SECRET_SLOT_BYTES = 2 * 1024 * 1024;
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;

type Obj = Record<string, unknown>;
function object(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Shared strict parser for deferred secret slot values. Callers must never
 * log or persist the returned values. */
export function parseSecretSlotValues(raw: unknown): Map<string, string> | null {
  if (!Array.isArray(raw) || raw.length > MAX_SECRET_SLOTS) return null;
  const slots = new Map<string, string>();
  const encoder = new TextEncoder();
  let total = 0;
  for (const item of raw) {
    if (
      !object(item) ||
      Object.keys(item).length !== 2 ||
      typeof item.ref !== "string" ||
      !REF.test(item.ref) ||
      slots.has(item.ref) ||
      typeof item.value !== "string" ||
      item.value.trim() === ""
    )
      return null;
    const bytes = encoder.encode(item.value).byteLength;
    total += bytes;
    if (bytes > MAX_SECRET_SLOT_BYTES || total > MAX_TOTAL_SECRET_SLOT_BYTES) return null;
    slots.set(item.ref, item.value);
  }
  return slots;
}

export function assertExactSecretSlots(
  required: readonly { ref: string }[],
  values: ReadonlyMap<string, string>,
  message = "Slots incomplets ou inattendus",
): void {
  const refs = new Set(required.map(({ ref }) => ref));
  if (refs.size !== values.size || [...refs].some((ref) => !values.has(ref)))
    throw new ValidationError(message);
}
