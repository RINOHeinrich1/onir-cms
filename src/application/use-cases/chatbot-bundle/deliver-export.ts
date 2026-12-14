import type { Actor } from "@/application/actor";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "@/application/errors";
import { assertChatbotExportAccess, parseExportOptions } from "./export-chatbot";

export type ExportDelivery = {
  text: string;
  recordCount: number;
  assetCount: number;
  archive?: Uint8Array;
  archiveDigest?: string;
};
export type ExportAudit = {
  actorId: string;
  organizationId: string;
  linkId: string | null;
  correlationId: string;
  outcome: "prepared" | "denied" | "failed";
  status: number;
  includeRecords: boolean;
  includeAssets: boolean;
  includeRecordAssets: boolean;
  includeAiPreference: boolean;
  includeWebhooks: boolean;
  recordCount: number;
  assetCount: number;
};

type Dependencies = {
  refreshActor: () => Promise<Actor>;
  snapshot: (actor: Actor, linkId: string, input: unknown) => Promise<ExportDelivery>;
  withPermit: <T>(org: string, run: (assertHeld: () => void) => Promise<T>) => Promise<T>;
  audit: (event: ExportAudit) => Promise<void>;
  now?: () => number;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fresh authorization and dependency checks, then delivery of the exact
 * validated bytes. No bundle contents, raw options or exception in audit. */
export async function deliverChatbotExport(
  deps: Dependencies,
  actor: Actor,
  requestedLinkId: string,
  input: unknown,
  correlationId: string,
): Promise<ExportDelivery> {
  const now = deps.now ?? Date.now;
  const deadline = now() + 60_000;
  const org = actor.organizationId;
  let audit: ExportAudit | null =
    org === null
      ? null
      : {
          actorId: actor.id,
          organizationId: org,
          linkId: null,
          correlationId,
          outcome: "denied",
          status: 403,
          includeRecords: false,
          includeAssets: false,
          includeRecordAssets: false,
          includeAiPreference: false,
          includeWebhooks: false,
          recordCount: 0,
          assetCount: 0,
        };
  function checkDeadline(): void {
    if (now() >= deadline) throw new AppError("Délai d'export dépassé", 503);
  }
  try {
    const options = parseExportOptions(input);
    if (audit !== null) {
      audit = {
        ...audit,
        includeRecords: options.includeRecords,
        includeAssets: options.includeAssets,
        includeRecordAssets: options.includeRecordAssets,
        includeAiPreference: options.includeAiPreference,
        includeWebhooks: options.includeWebhooks,
      };
    }
    const organizationId = assertChatbotExportAccess(actor, options);
    if (!UUID.test(requestedLinkId)) throw new NotFoundError("Chatbot introuvable");
    const linkId = requestedLinkId.toLowerCase();
    const safeInput = { ...options, acknowledgeSensitiveContent: true };
    async function refresh(): Promise<Actor> {
      checkDeadline();
      const fresh = await deps.refreshActor();
      if (
        fresh.id !== actor.id ||
        fresh.organizationId !== organizationId ||
        fresh.role !== actor.role ||
        fresh.isSuperAdmin !== actor.isSuperAdmin
      )
        throw new ForbiddenError("Contexte d'export modifié");
      assertChatbotExportAccess(fresh, options);
      checkDeadline();
      return fresh;
    }
    return await deps.withPermit(organizationId, async (assertHeld) => {
      assertHeld();
      const first = await deps.snapshot(await refresh(), linkId, safeInput);
      // Repeat all authorized dependency reads in a fresh snapshot. Comparing
      // exact bytes is intentionally conservative (even ordering changes fail).
      assertHeld();
      const second = await deps.snapshot(await refresh(), linkId, safeInput);
      if (
        first.text !== second.text ||
        first.recordCount !== second.recordCount ||
        first.assetCount !== second.assetCount ||
        first.archiveDigest !== second.archiveDigest ||
        (first.archive === undefined) !== (second.archive === undefined)
      )
        throw new ConflictError("Configuration ou dépendances modifiées pendant l'export");
      await refresh();
      assertHeld();
      if (audit === null) throw new ForbiddenError();
      audit = {
        ...audit,
        linkId,
        outcome: "prepared",
        status: 200,
        recordCount: second.recordCount,
        assetCount: second.assetCount,
      };
      // Audit is mandatory before any delivery. "prepared" does not assert
      // that the browser actually received the file.
      await deps.audit(audit);
      await refresh();
      assertHeld();
      return second;
    });
  } catch (error) {
    if (audit !== null) {
      const status = error instanceof AppError ? error.status : 500;
      // No foreign or unverified link id on failure. Counts are never logged
      // for a refused export, including revocation after preparation.
      await deps.audit({
        ...audit,
        linkId: null,
        outcome: status < 500 ? "denied" : "failed",
        status,
        recordCount: 0,
        assetCount: 0,
      });
    }
    throw error;
  }
}
