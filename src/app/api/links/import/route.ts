import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { organizationOf } from "@/application/actor";
import { AppError, ForbiddenError, ValidationError } from "@/application/errors";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import { assertPreviewAccess } from "@/application/use-cases/chatbot-bundle/preview-import";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import { commitBundleImport } from "@/infrastructure/chatbot-bundle/import-commit-transaction";
import { recordBundleImportAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { getPool } from "@/infrastructure/db/pool";
import { requireUser } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// 2 MiB of decoded slots plus the bounded 5 MiB manifest and JSON escaping.
const MAX_BODY = 12 * 1024 * 1024;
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
    const org = organizationOf(initial.actor);
    assertPreviewAccess(initial.actor);
    const raw = await readBody(request);
    const input = parseCommitImportInput(raw);
    const pool = getPool();
    const result = await withBundleExportPermit(pool, org, (assertHeld) =>
      commitBundleImport(pool, initial.actor, initial.session, input, correlationId, assertHeld),
    );
    return NextResponse.json(result, {
      status: result.replayed ? 200 : 201,
      headers,
    });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    const messages: Record<number, string> = {
      400: "Enveloppe d'importation invalide",
      401: "Authentification requise",
      403: "Importation non autorisée",
      404: "Dépendance d'importation introuvable",
      409: "Plan modifié ou conflit d'importation",
      413: "Requête trop volumineuse",
      503: "Importation momentanément indisponible",
    };
    // Content-free audit for a refusal/failure after authentication. The
    // coordinator audits committed and replayed outcomes in the transaction.
    const initial = await requireUser(request).catch(() => null);
    if (initial?.actor.organizationId) {
      await recordBundleImportAudit(getPool(), {
        organizationId: initial.actor.organizationId,
        actorId: initial.actor.id,
        linkId: null,
        correlationId,
        outcome: status === 401 || status === 403 ? "denied" : "failed",
        status,
      }).catch(() => undefined);
    }
    process.stderr.write(`[bundle-import] ${correlationId} status=${status}\n`);
    return NextResponse.json(
      { error: messages[status] ?? "Importation impossible" },
      { status, headers: { ...headers, ...(status === 503 ? { "Retry-After": "5" } : {}) } },
    );
  }
}
