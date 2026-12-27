import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { AppError, ForbiddenError, ValidationError } from "@/application/errors";
import { deliverChatbotExport } from "@/application/use-cases/chatbot-bundle/deliver-export";
import { RegisteredBundleV1Error } from "@/application/use-cases/chatbot-bundle/registered-v1-error";
import {
  REGISTERED_BUNDLE_V1_CODE,
  REGISTERED_BUNDLE_V1_MESSAGE,
} from "@/domain/chatbot-bundle/registered-v1";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import { exportChatbotSnapshot } from "@/infrastructure/chatbot-bundle/export-snapshot";
import { recordBundleExportAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { getPool } from "@/infrastructure/db/pool";
import { mediaStorage } from "@/infrastructure/storage";
import { requireUser } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const MAX_BODY = 128 * 1024;
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

async function readOptions(request: Request): Promise<unknown> {
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new ValidationError("Corps JSON requis");
  if (request.headers.get("sec-fetch-site") === "cross-site") throw new ForbiddenError();
  const reader = request.body?.getReader();
  if (reader === undefined) throw new ValidationError();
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
    // Cancel without awaiting an untrusted producer; no export started yet.
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** POST rather than GET: explicit options, no identifiers in query strings,
 * no prefetch and no public download URL. Cookie session only. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const correlationId = randomUUID();
  try {
    const initial = await requireUser(request);
    const { id } = await context.params;
    const input = await readOptions(request);
    const pool = getPool();
    const result = await deliverChatbotExport(
      {
        async refreshActor() {
          const current = await requireUser(request);
          if (current.session.id !== initial.session.id) throw new ForbiddenError();
          return current.actor;
        },
        snapshot: (actor, linkId, options) =>
          exportChatbotSnapshot(pool, actor, linkId, options, mediaStorage),
        withPermit: (org, run) => withBundleExportPermit(pool, org, run),
        audit: (event) => recordBundleExportAudit(pool, event),
      },
      initial.actor,
      id,
      input,
      correlationId,
    );
    const archive = result.archive === undefined ? null : Buffer.from(result.archive);
    return new NextResponse(archive ?? result.text, {
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": archive === null ? "application/json; charset=utf-8" : "application/zip",
        "Content-Disposition":
          archive === null
            ? 'attachment; filename="chatbot.chatbot.json"'
            : 'attachment; filename="chatbot.onir-chatbot"',
        "X-Request-Id": correlationId,
      },
    });
  } catch (error) {
    // Do not forward or log exception messages, causes or user-controlled data.
    const status = error instanceof AppError ? error.status : 500;
    const messages: Record<number, string> = {
      400: "Export impossible : options invalides ou ressource locale non incluse (activez les assets des fiches).",
      401: "Authentification requise",
      403: "Export non autorisé",
      404: "Chatbot ou dépendance introuvable",
      409: "Configuration modifiée ; relancez l'export",
      413: "Requête trop volumineuse",
      503: "Export momentanément indisponible",
    };
    const headers = {
      ...PRIVATE_HEADERS,
      "X-Request-Id": correlationId,
      ...(status === 503 ? { "Retry-After": "5" } : {}),
    };
    // Audit failures and unauthenticated/malformed requests still have a
    // content-free correlation in the service log.
    process.stderr.write(`[bundle-export] ${correlationId} status=${status}\n`);
    return NextResponse.json(
      error instanceof RegisteredBundleV1Error
        ? { error: REGISTERED_BUNDLE_V1_MESSAGE, code: REGISTERED_BUNDLE_V1_CODE }
        : { error: messages[status] ?? "Export impossible" },
      { status, headers },
    );
  }
}
