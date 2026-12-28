import { NextResponse } from "next/server";
import { prepareProjectDecisionDraft } from "@/application/use-cases/project-bundle/prepare-decision-draft";
import { projectPreviewDependencies } from "@/infrastructure/project-bundle/preview-dependencies";
import { errorResponse } from "../../_lib/errors";
import { readProjectBundleBody } from "../../_lib/project-bundle-body";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** C3-A only. A /plan response has stage decision_draft and is never ready. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:create");
    const text = await readProjectBundleBody(request);
    const result = await prepareProjectDecisionDraft(projectPreviewDependencies(), actor, text);
    if (!result.ok)
      return NextResponse.json(
        { ok: false, issues: result.issues },
        { status: result.status, headers },
      );
    return NextResponse.json(result, { status: 200, headers });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
