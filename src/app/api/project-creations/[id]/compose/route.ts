import type { NextResponse } from "next/server";
import { creationResponse } from "@/app/api/_lib/project-creation-stream";
import { composeProjectCreation } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { projectCreationDependencies } from "@/infrastructure/project-creation/container";
import {
  authorizeProjectCreation,
  projectCreationError,
  readProjectCreationBody,
} from "../../../_lib/project-creation-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { actor, session } = await authorizeProjectCreation(request);
    const body = await readProjectCreationBody(request);
    return creationResponse(
      request,
      "compose",
      async (observe, meta) =>
        composeProjectCreation(
          projectCreationDependencies(observe, meta?.executionId),
          actor,
          (await context.params).id,
          body,
          meta === undefined ? undefined : { executionId: meta.executionId },
        ),
      { organizationId: actor.organizationId ?? "", actorId: actor.id, sessionId: session.id },
    );
  } catch (error) {
    return projectCreationError(error);
  }
}
