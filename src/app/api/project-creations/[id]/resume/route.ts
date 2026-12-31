import type { NextResponse } from "next/server";
import { creationResponse } from "@/app/api/_lib/project-creation-stream";
import { resumeProjectCreation } from "@/application/use-cases/project-creation/project-creation-orchestrator";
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
      "resume",
      async (observe) =>
        resumeProjectCreation(
          projectCreationDependencies(observe),
          actor,
          session.id,
          (await context.params).id,
          body,
        ),
      { organizationId: actor.organizationId ?? "", actorId: actor.id, sessionId: session.id },
    );
  } catch (error) {
    return projectCreationError(error);
  }
}
