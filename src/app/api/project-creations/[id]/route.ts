import type { NextResponse } from "next/server";
import { creationResponse } from "@/app/api/_lib/project-creation-stream";
import { getProjectCreation } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { projectCreationDependencies } from "@/infrastructure/project-creation/container";
import { authorizeProjectCreation, projectCreationError } from "../../_lib/project-creation-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { actor, session } = await authorizeProjectCreation(request);
    return creationResponse(
      request,
      "read",
      async (observe) =>
        getProjectCreation(
          projectCreationDependencies(observe),
          actor,
          (await context.params).id,
          session.id,
        ),
      { organizationId: actor.organizationId ?? "", actorId: actor.id, sessionId: session.id },
    );
  } catch (error) {
    return projectCreationError(error);
  }
}
