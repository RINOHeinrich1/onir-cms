import { NextResponse } from "next/server";
import { resumeProjectCreation } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { projectCreationDependencies } from "@/infrastructure/project-creation/container";
import {
  authorizeProjectCreation,
  projectCreationError,
  projectCreationHeaders,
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
    const state = await resumeProjectCreation(
      projectCreationDependencies(),
      actor,
      session.id,
      (await context.params).id,
      body,
    );
    return NextResponse.json(state, { headers: projectCreationHeaders });
  } catch (error) {
    return projectCreationError(error);
  }
}
