import { NextResponse } from "next/server";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { errorResponse } from "../../_lib/errors";
import { readProjectBundleBody } from "../../_lib/project-bundle-body";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** UI05-C1: inspect a portable ProjectBundle, no provisioner or AI. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:create");
    const text = await readProjectBundleBody(request);
    const result = await previewProjectResolution(projectPreviewDependencies(), actor, text);
    return NextResponse.json(result, { status: result.ok ? 200 : 400, headers });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
