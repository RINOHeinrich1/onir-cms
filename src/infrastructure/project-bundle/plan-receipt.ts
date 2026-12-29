import type { ProjectPlanReceipt } from "@/domain/project-bundle/final-plan";
import {
  issueScopedPreviewReceipt,
  type PreviewReceiptContext,
  verifyScopedPreviewReceipt,
} from "@/infrastructure/chatbot-bundle/preview-receipt";

const domain = "onir.project.final.confirmation.v1";

function valid(secret: string, context: PreviewReceiptContext, now: number) {
  return (
    secret.length > 0 &&
    !!context.sessionId &&
    !!context.actor.organizationId &&
    !!context.actor.id &&
    /^sha256:[a-f0-9]{64}$/.test(context.planHash) &&
    Number.isFinite(now)
  );
}

export function issueProjectPlanReceipt(
  secret: string,
  context: PreviewReceiptContext,
  now = Date.now(),
): ProjectPlanReceipt {
  if (!valid(secret, context, now)) throw new Error("Invalid project confirmation context");
  return issueScopedPreviewReceipt(domain, secret, context, now);
}

/** C3-D must additionally reauthorize the active session and reconstruct
 * the complete plan inside its commit boundary. This verifies no reservation. */
export function verifyProjectPlanReceipt(
  secret: string,
  context: PreviewReceiptContext,
  receipt: unknown,
  now = Date.now(),
): boolean {
  if (
    !valid(secret, context, now) ||
    receipt === null ||
    typeof receipt !== "object" ||
    Array.isArray(receipt) ||
    Object.keys(receipt).length !== 2 ||
    !Object.hasOwn(receipt, "expiresAt") ||
    !Object.hasOwn(receipt, "proof")
  )
    return false;
  return verifyScopedPreviewReceipt(domain, secret, context, receipt, now);
}
