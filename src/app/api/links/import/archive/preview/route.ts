import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { AppError, ForbiddenError } from "@/application/errors";
import { deliverChatbotPreview } from "@/application/use-cases/chatbot-bundle/deliver-preview";
import { assertPreviewAccess } from "@/application/use-cases/chatbot-bundle/preview-import";
import { readBundleArchive } from "@/infrastructure/chatbot-bundle/archive-transport";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import { issuePreviewReceipt } from "@/infrastructure/chatbot-bundle/preview-receipt";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import {
  assertArchiveImportEnabled,
  assertArchiveRequestHeaders,
  readArchiveRequest,
} from "@/infrastructure/chatbot-bundle/read-archive-request";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { recordBundlePreviewAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { getPool } from "@/infrastructure/db/pool";
import { requireUser } from "../../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Inspection only. No receipt issued until B06.B commit is fully connected.
export async function POST(request: Request): Promise<NextResponse> {
  const correlationId = randomUUID();
  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": correlationId,
  };
  let initial: Awaited<ReturnType<typeof requireUser>> | undefined;
  let deliveryStarted = false;
  try {
    initial = await requireUser(request);
    const authenticated = initial;
    const org = assertPreviewAccess(authenticated.actor);
    assertArchiveImportEnabled();
    assertArchiveRequestHeaders(request);
    const pool = getPool();
    const refreshActor = async () => {
      const current = await requireUser(request);
      if (
        current.session.id !== authenticated.session.id ||
        current.actor.id !== authenticated.actor.id ||
        current.actor.organizationId !== org ||
        current.actor.role !== authenticated.actor.role ||
        current.actor.isSuperAdmin !== authenticated.actor.isSuperAdmin
      )
        throw new ForbiddenError();
      assertPreviewAccess(current.actor);
      return current.actor;
    };
    const result = await withBundleExportPermit(pool, org, async (assertHeld) => {
      await refreshActor();
      assertHeld();
      const { metadata, archive } = await readArchiveRequest(request, 512 * 1024);
      await refreshActor();
      assertHeld();
      const verified = readBundleArchive(archive);
      const context = { digest: verified.archiveDigest, supplied: verified.supplied };
      deliveryStarted = true;
      // Reuse the already acquired permit; no second advisory-lock acquisition.
      return deliverChatbotPreview(
        {
          refreshActor,
          snapshot: (actor, input) => previewChatbotSnapshot(pool, actor, input, context),
          withPermit: async (tenant, run) => {
            if (tenant !== org) throw new ForbiddenError();
            assertHeld();
            return run(assertHeld);
          },
          audit: (event) => recordBundlePreviewAudit(pool, event),
        },
        authenticated.actor,
        { ...metadata, bundle: verified.text },
        correlationId,
      );
    });
    const response =
      result.ok && (result.status === "ready" || result.status === "secrets_required")
        ? {
            ...result,
            confirmation: issuePreviewReceipt(sessionSecret(), {
              actor: authenticated.actor,
              sessionId: authenticated.session.id,
              planHash: result.planHash,
            }),
          }
        : result;
    return NextResponse.json(response, { status: result.ok ? 200 : 400, headers });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    if (!deliveryStarted && initial?.actor.organizationId) {
      await recordBundlePreviewAudit(getPool(), {
        organizationId: initial.actor.organizationId,
        actorId: initial.actor.id,
        correlationId,
        outcome: status === 401 || status === 403 ? "denied" : "failed",
        status,
        includeRecords: false,
        recordCount: 0,
      }).catch(() => undefined);
    }
    process.stderr.write(`[bundle-archive-preview] ${correlationId} status=${status}\n`);
    return NextResponse.json(
      { error: "Inspection archive impossible" },
      {
        status,
        headers: { ...headers, ...(status === 503 ? { "Retry-After": "5" } : {}) },
      },
    );
  }
}
