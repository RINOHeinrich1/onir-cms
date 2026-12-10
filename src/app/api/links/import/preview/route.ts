import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { AppError, ForbiddenError, ValidationError } from "@/application/errors";
import { deliverChatbotPreview } from "@/application/use-cases/chatbot-bundle/deliver-preview";
import { assertPreviewAccess } from "@/application/use-cases/chatbot-bundle/preview-import";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import { issuePreviewReceipt } from "@/infrastructure/chatbot-bundle/preview-receipt";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { recordBundlePreviewAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { getPool } from "@/infrastructure/db/pool";
import { requireUser } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Envelope escaping overhead; decoded manifest independently limited to 5 MiB.
const MAX_BODY = 8 * 1024 * 1024;
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get("sec-fetch-site") === "cross-site") throw new ForbiddenError();
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new ValidationError("Corps JSON requis");
  const reader = request.body?.getReader();
  if (!reader) throw new ValidationError();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BODY) throw new AppError("Requête trop volumineuse", 413);
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new ValidationError("Requête JSON invalide");
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const correlationId = randomUUID();
  const headers = { ...HEADERS, "X-Request-Id": correlationId };
  try {
    const initial = await requireUser(request);
    const pool = getPool();
    // Do not allocate a large body for an actor without base import rights.
    // Audit this denial using the same safe adapter as the delivery path.
    let raw: unknown;
    try {
      assertPreviewAccess(initial.actor);
      raw = await readBody(request);
    } catch (error) {
      if (initial.actor.organizationId !== null) {
        const status = error instanceof AppError ? error.status : 500;
        await recordBundlePreviewAudit(pool, {
          organizationId: initial.actor.organizationId,
          actorId: initial.actor.id,
          correlationId,
          outcome: status === 401 || status === 403 ? "denied" : "failed",
          status,
          includeRecords: false,
          recordCount: 0,
        });
      }
      throw error;
    }
    const result = await deliverChatbotPreview(
      {
        async refreshActor() {
          const current = await requireUser(request);
          if (current.session.id !== initial.session.id) throw new ForbiddenError();
          return current.actor;
        },
        snapshot: (actor, input) => previewChatbotSnapshot(pool, actor, input),
        // Shared with exports to bound expensive work across all app instances.
        withPermit: (org, run) => withBundleExportPermit(pool, org, run),
        audit: (event) => recordBundlePreviewAudit(pool, event),
      },
      initial.actor,
      raw,
      correlationId,
    );
    const response =
      result.ok && (result.status === "ready" || result.status === "secrets_required")
        ? {
            ...result,
            confirmation: issuePreviewReceipt(sessionSecret(), {
              actor: initial.actor,
              sessionId: initial.session.id,
              planHash: result.planHash,
            }),
          }
        : result;
    return NextResponse.json(response, { status: result.ok ? 200 : 400, headers });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    const messages: Record<number, string> = {
      400: "Bundle ou options invalides",
      401: "Authentification requise",
      403: "Inspection non autorisée",
      409: "Plan modifié ; relancez l'inspection",
      413: "Requête trop volumineuse",
      503: "Inspection momentanément indisponible",
    };
    process.stderr.write(`[bundle-preview] ${correlationId} status=${status}\n`);
    return NextResponse.json(
      { error: messages[status] ?? "Inspection impossible" },
      {
        status,
        headers: { ...headers, ...(status === 503 ? { "Retry-After": "5" } : {}) },
      },
    );
  }
}
