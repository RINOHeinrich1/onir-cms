import { NextResponse } from "next/server";
import { assertCan, organizationOf } from "@/application/actor";
import { AppError, ForbiddenError } from "@/application/errors";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import {
  assertArchiveImportEnabled,
  readArchiveRequest,
} from "@/infrastructure/chatbot-bundle/read-archive-request";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { getPool } from "@/infrastructure/db/pool";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { readFinalProjectArchive } from "@/infrastructure/project-bundle/project-archive";
import { readProjectBundleBody } from "../../../_lib/project-bundle-body";
import { requireUser } from "../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

/** Read-only C3-C; same bounded permit as native bundle ZIP handling. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site === "cross-site" || site === "same-site") throw new ForbiddenError();
    const authorize = async () => {
      const current = await requireUser(request);
      assertCan(current.actor, "links:create");
      assertCan(current.actor, "project:read");
      assertCan(current.actor, "project:write");
      return current;
    };
    const { actor, session } = await authorize();
    const org = organizationOf(actor);
    const refresh = async () => {
      const { actor: current, session: currentSession } = await authorize();
      if (
        currentSession.id !== session.id ||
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
            readFinalProjectArchive(archive, metadata),
          )
        : { text: jsonText ?? "", supplied: undefined };
      await refresh();
      assertHeld();
      const resolved = await resolveProjectFinalPlan(
        projectPreviewDependencies(true),
        actor,
        session.id,
        input.text,
        input.supplied,
        async (planHash) => {
          await refresh();
          assertHeld();
          return issueProjectPlanReceipt(sessionSecret(), {
            actor,
            sessionId: session.id,
            planHash,
          });
        },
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
      { error: "Confirmation du projet impossible" },
      {
        status,
        headers: { ...headers, ...(status === 503 ? { "Retry-After": "5" } : {}) },
      },
    );
  }
}
