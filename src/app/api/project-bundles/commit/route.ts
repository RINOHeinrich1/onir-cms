import { NextResponse } from "next/server";
import { AppError, ForbiddenError, ValidationError } from "@/application/errors";
import { withBundleExportPermit } from "@/infrastructure/chatbot-bundle/export-permit";
import {
  assertArchiveImportEnabled,
  readArchiveRequest,
} from "@/infrastructure/chatbot-bundle/read-archive-request";
import { getPool } from "@/infrastructure/db/pool";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { readProjectCommitArchive } from "@/infrastructure/project-bundle/project-archive";
import { requireUser } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new ForbiddenError();
    const current = await requireUser(request);
    const binary =
      request.headers.get("content-type")?.trim().toLowerCase() === "application/octet-stream";
    const org = current.actor.organizationId;
    if (org === null) throw new ForbiddenError();
    let body: unknown;
    let supplied: ReadonlyMap<string, Buffer> | undefined;
    if (binary) {
      assertArchiveImportEnabled();
      const result = await withBundleExportPermit(getPool(), org, async (assertHeld) => {
        const { metadata, archive } = await readArchiveRequest(request, 512 * 1024);
        assertHeld();
        const read = readProjectCommitArchive(archive, metadata);
        return {
          body: {
            bundle: JSON.parse(read.bundleText) as unknown,
            choices: metadata.choices,
            basisHash: metadata.basisHash,
            planHash: metadata.planHash,
            confirmation: metadata.confirmation,
            idempotencyKey: metadata.idempotencyKey,
            secretValues: metadata.secretValues,
          },
          supplied: read.supplied,
        };
      });
      body = result.body;
      supplied = result.supplied;
    } else {
      const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json")
        throw new ValidationError("Content-Type application/json requis");
      body = (await request.json()) as unknown;
    }
    const result = await commitFinalProjectPlan(getPool(), current.actor, current.session, body, {
      route: "bundle_import",
      ...(supplied === undefined ? {} : { supplied }),
    });
    return NextResponse.json(result, { status: result.replayed ? 200 : 201, headers: HEADERS });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    return NextResponse.json(
      { error: "Enveloppe d'importation projet invalide" },
      { status, headers: HEADERS },
    );
  }
}
