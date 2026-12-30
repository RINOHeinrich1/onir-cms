import { NextResponse } from "next/server";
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
    const state = await createProjectCreation(
      projectCreationDependencies(),
      actor,
      session,
      body,
      request.headers.get("idempotency-key") ?? request.headers.get("x-idempotency-key"),
    );
    return NextResponse.json(state, { status: 200, headers: projectCreationHeaders });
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
    const state = await getProjectCreation(
      projectCreationDependencies(),
      actor,
      flowId,
      session.id,
    );
    return NextResponse.json(state, { headers: projectCreationHeaders });
  } catch (error) {
    return projectCreationError(error);
  }
}
