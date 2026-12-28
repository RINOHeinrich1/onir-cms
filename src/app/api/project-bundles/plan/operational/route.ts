import { NextResponse } from "next/server";
import { organizationOf } from "@/application/actor";
import { AppError, ForbiddenError } from "@/application/errors";
import { resolveProjectOperational } from "@/application/use-cases/project-bundle/resolve-operational";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import {
  assertArchiveImportEnabled,
  readArchiveRequest,
} from "@/infrastructure/chatbot-bundle/read-archive-request";
import { getPool } from "@/infrastructure/db/pool";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { readProjectArchive } from "@/infrastructure/project-bundle/project-archive";
import { readProjectBundleBody } from "../../../_lib/project-bundle-body";
import { requireRole } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Read-only B3; same bounded permit as native bundle ZIP handling. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:create");
    const org = organizationOf(actor);
    const refresh = async () => {
      const current = await requireRole(request, "links:create");
      if (
        current.id !== actor.id ||
        current.organizationId !== org ||
        current.role !== actor.role ||
        current.isSuperAdmin !== actor.isSuperAdmin
      )
        throw new ForbiddenError();
    };
    const binary =
      request.headers.get("content-type")?.trim().toLowerCase() === "application/octet-stream";
    if (binary) assertArchiveImportEnabled();
    // JSON body reading uses the existing bounded reader outside the shared
    // package permit. Binary streaming is bounded by the native 60s timeout.
    const jsonText = binary ? undefined : await readProjectBundleBody(request);
    const result = await withBundleExportPermit(getPool(), org, async (assertHeld) => {
      await refresh();
      assertHeld();
      const input = binary
        ? await readArchiveRequest(request, 512 * 1024).then(({ archive, metadata }) =>
            readProjectArchive(archive, metadata),
          )
        : { text: jsonText ?? "", supplied: undefined };
      await refresh();
      assertHeld();
      const resolved = await resolveProjectOperational(
        projectPreviewDependencies(true),
        actor,
        input.text,
        input.supplied,
      );
      await refresh();
      assertHeld();
      return resolved;
    });
    return NextResponse.json(result, { status: result.ok ? 200 : result.status, headers });
  } catch (error) {
    // No raw exceptions, package paths, webhook/secret data or provider IDs.
    const status = error instanceof AppError ? error.status : 500;
    return NextResponse.json(
      { error: "Inspection opérationnelle impossible" },
      {
        status,
        headers: { ...headers, ...(status === 503 ? { "Retry-After": "5" } : {}) },
      },
    );
  }
}
