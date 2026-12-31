import { NextResponse } from "next/server";
import { creationResponse } from "@/app/api/_lib/project-creation-stream";
import {
  createProjectCreation,
  getProjectCreation,
  listProjectCreations,
} from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { projectCreationDependencies } from "@/infrastructure/project-creation/container";
import {
  authorizeProjectCreation,
  projectCreationError,
  projectCreationHeaders,
  readProjectCreationBody,
} from "../_lib/project-creation-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const { actor, session } = await authorizeProjectCreation(request);
    const body = await readProjectCreationBody(request);
    return creationResponse(
      request,
      "describe",
      async (observe) =>
        createProjectCreation(
          projectCreationDependencies(observe),
          actor,
          session,
          body,
          request.headers.get("idempotency-key") ?? request.headers.get("x-idempotency-key"),
        ),
      { organizationId: actor.organizationId ?? "", actorId: actor.id, sessionId: session.id },
    );
  } catch (error) {
    return projectCreationError(error);
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const { actor, session } = await authorizeProjectCreation(request);
    const flowId = new URL(request.url).searchParams.get("parcours");
    if (!flowId)
      return NextResponse.json(
        { flows: await listProjectCreations(projectCreationDependencies(), actor) },
        { headers: projectCreationHeaders },
      );
    return creationResponse(
      request,
      "read",
      async (observe) =>
        getProjectCreation(projectCreationDependencies(observe), actor, flowId, session.id),
      { organizationId: actor.organizationId ?? "", actorId: actor.id, sessionId: session.id },
    );
  } catch (error) {
    return projectCreationError(error);
  }
}
