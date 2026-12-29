import { createHmac, timingSafeEqual } from "node:crypto";
import type { Actor } from "@/application/actor";

export const PREVIEW_TTL_MS = 10 * 60_000;
export type PreviewReceiptContext = { actor: Actor; sessionId: string; planHash: string };
export type PreviewReceipt = { expiresAt: string; proof: string };

const legacyDomain = "onir.bundle.preview.v1";
function signature(
  secret: string,
  context: PreviewReceiptContext,
  expiresAt: string,
  domain: string,
): string {
  const { actor, sessionId, planHash } = context;
  return createHmac("sha256", secret)
    .update(
      JSON.stringify([
        domain,
        actor.id,
        actor.organizationId,
        actor.role,
        actor.isSuperAdmin,
        sessionId,
        planHash,
        expiresAt,
      ]),
    )
    .digest("hex");
}

/** Detached proof: no bundle or secret values persisted or exposed. */
export function issuePreviewReceipt(
  secret: string,
  context: PreviewReceiptContext,
  now = Date.now(),
): PreviewReceipt {
  return issueScopedPreviewReceipt(legacyDomain, secret, context, now);
}

export function issueScopedPreviewReceipt(
  domain: string,
  secret: string,
  context: PreviewReceiptContext,
  now: number,
): PreviewReceipt {
  const expiresAt = new Date(now + PREVIEW_TTL_MS).toISOString();
  return { expiresAt, proof: signature(secret, context, expiresAt, domain) };
}

/** Future B04 must additionally reauthorize and rebuild the plan in its own
 * transaction. This helper proves only freshness and binding to a session. */
export function verifyPreviewReceipt(
  secret: string,
  context: PreviewReceiptContext,
  receipt: unknown,
  now = Date.now(),
): boolean {
  return verifyScopedPreviewReceipt(legacyDomain, secret, context, receipt, now);
}

export function verifyScopedPreviewReceipt(
  domain: string,
  secret: string,
  context: PreviewReceiptContext,
  receipt: unknown,
  now: number,
): boolean {
  if (receipt === null || typeof receipt !== "object" || Array.isArray(receipt)) return false;
  const { expiresAt, proof } = receipt as Partial<PreviewReceipt>;
  if (typeof expiresAt !== "string" || typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof))
    return false;
  const expiry = Date.parse(expiresAt);
  if (
    !Number.isFinite(expiry) ||
    expiry <= now ||
    expiry > now + PREVIEW_TTL_MS ||
    new Date(expiry).toISOString() !== expiresAt
  )
    return false;
  return timingSafeEqual(
    Buffer.from(proof, "hex"),
    Buffer.from(signature(secret, context, expiresAt, domain), "hex"),
  );
}
