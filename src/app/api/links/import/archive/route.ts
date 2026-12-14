import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { AppError } from "@/application/errors";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import { assertPreviewAccess } from "@/application/use-cases/chatbot-bundle/preview-import";
import { readBundleArchive } from "@/infrastructure/chatbot-bundle/archive-transport";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import { commitBundleImport } from "@/infrastructure/chatbot-bundle/import-commit-transaction";
import {
  assertArchiveImportEnabled,
  readArchiveRequest,
} from "@/infrastructure/chatbot-bundle/read-archive-request";
import { recordBundleImportAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { getPool } from "@/infrastructure/db/pool";
import { requireUser } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request): Promise<NextResponse> {
  const correlationId = randomUUID();
  const headers = { ...HEADERS, "X-Request-Id": correlationId };
  let initial: Awaited<ReturnType<typeof requireUser>> | undefined;
  try {
    initial = await requireUser(request);
    const authenticated = initial;
    const org = assertPreviewAccess(authenticated.actor);
    assertArchiveImportEnabled();
    const pool = getPool();
    const result = await withBundleExportPermit(pool, org, async (assertHeld) => {
      const { metadata, archive } = await readArchiveRequest(request);
      assertHeld();
      const verified = readBundleArchive(archive);
      const input = parseCommitImportInput({ ...metadata, bundle: verified.text });
      const context = { digest: verified.archiveDigest, supplied: verified.supplied };
      return commitBundleImport(
        pool,
        authenticated.actor,
        authenticated.session,
        input,
        correlationId,
        assertHeld,
        context,
      );
    });
    return NextResponse.json(result, { status: result.replayed ? 200 : 201, headers });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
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
    const messages: Record<number, string> = {
      400: "Archive ou enveloppe invalide",
      401: "Authentification requise",
      403: "Importation non autorisée",
      409: "Plan modifié ou conflit d'importation",
      413: "Archive trop volumineuse",
      503: "Importation momentanément indisponible",
    };
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : "unknown";
    process.stderr.write(`[bundle-archive-import] ${correlationId} status=${status} ${reason}\n`);
    return NextResponse.json(
      { error: messages[status] ?? "Importation impossible" },
      { status, headers: { ...headers, ...(status === 503 ? { "Retry-After": "5" } : {}) } },
    );
  }
}
