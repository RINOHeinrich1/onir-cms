import type { Actor } from "@/application/actor";
import { AppError, ConflictError, ForbiddenError } from "@/application/errors";
import { canonicalBundleJson } from "./inspect-structural-dependencies";
import {
  assertPreviewAccess,
  type ImportPreview,
  type PreviewInput,
  parsePreviewInput,
} from "./preview-import";

export type PreviewAudit = {
  organizationId: string;
  actorId: string;
  correlationId: string;
  outcome: "prepared" | "denied" | "failed";
  status: number;
  includeRecords: boolean;
  recordCount: number;
};
type Dependencies = {
  refreshActor: () => Promise<Actor>;
  snapshot: (actor: Actor, input: PreviewInput) => Promise<ImportPreview>;
  withPermit: <T>(org: string, run: (assertHeld: () => void) => Promise<T>) => Promise<T>;
  audit: (event: PreviewAudit) => Promise<void>;
  now?: () => number;
};

/** Reauthorize, recompute in a fresh snapshot, audit before disclosure. The
 * only persistent write is the separate content-free audit, never the plan. */
export async function deliverChatbotPreview(
  deps: Dependencies,
  actor: Actor,
  raw: unknown,
  correlationId: string,
): Promise<ImportPreview> {
  const now = deps.now ?? Date.now;
  const deadline = now() + 60_000;
  let audit: PreviewAudit | null =
    actor.organizationId === null
      ? null
      : {
          organizationId: actor.organizationId,
          actorId: actor.id,
          correlationId,
          outcome: "denied",
          status: 403,
          includeRecords: false,
          recordCount: 0,
        };
  try {
    const org = assertPreviewAccess(actor);
    const input = parsePreviewInput(raw);
    const checkDeadline = () => {
      if (now() >= deadline) throw new AppError("Preview indisponible", 503);
    };
    async function refresh() {
      checkDeadline();
      const fresh = await deps.refreshActor();
      if (
        fresh.id !== actor.id ||
        fresh.organizationId !== org ||
        fresh.role !== actor.role ||
        fresh.isSuperAdmin !== actor.isSuperAdmin
      )
        throw new ForbiddenError();
      assertPreviewAccess(fresh);
      checkDeadline();
      return fresh;
    }
    return await deps.withPermit(org, async (assertHeld) => {
      assertHeld();
      const first = await deps.snapshot(await refresh(), input);
      assertHeld();
      const second = await deps.snapshot(await refresh(), input);
      if (canonicalBundleJson(first) !== canonicalBundleJson(second))
        throw new ConflictError("Plan modifié pendant l'inspection");
      await refresh();
      assertHeld();
      if (audit === null) throw new ForbiddenError();
      audit = {
        ...audit,
        outcome: second.ok ? "prepared" : "failed",
        status: second.ok ? 200 : 400,
        includeRecords: second.ok && input.dataOptions.includeRecords === true,
        recordCount: second.ok ? second.counts.recordsToCreate : 0,
      };
      await deps.audit(audit);
      await refresh();
      assertHeld();
      return second;
    });
  } catch (error) {
    // If a result was prepared and permission was subsequently revoked,
    // retain the prepared audit and append a separate denial/failure.
    if (audit !== null) {
      const status = error instanceof AppError ? error.status : 500;
      await deps.audit({
        ...audit,
        outcome: status === 401 || status === 403 ? "denied" : "failed",
        status,
        includeRecords: false,
        recordCount: 0,
      });
    }
    throw error;
  }
}
